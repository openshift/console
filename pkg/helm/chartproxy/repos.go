package chartproxy

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"oras.land/oras-go/v2/errdef"
	"oras.land/oras-go/v2/registry/remote"
	"oras.land/oras-go/v2/registry/remote/auth"
	"sigs.k8s.io/yaml"

	"github.com/Masterminds/semver/v3"
	ocispec "github.com/opencontainers/image-spec/specs-go/v1"
	chart "helm.sh/helm/v4/pkg/chart/v2"
	"helm.sh/helm/v4/pkg/registry"
	repo "helm.sh/helm/v4/pkg/repo/v1"
	v1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	corev1 "k8s.io/client-go/kubernetes/typed/core/v1"
	"k8s.io/klog/v2"

	"github.com/openshift/library-go/pkg/crypto"

	"github.com/openshift/console/pkg/helm/fetcherr"
	"github.com/openshift/console/pkg/helm/utils"
)

const (
	configNamespace           = "openshift-config"
	warning                   = "console-warning"
	ErrorMessage              = "The following repositories seem to be invalid or unreachable: "
	maxIndexFileSize          = 10 << 20         // 10 MB
	maxOCIBlobSize            = 1 << 20          // 1 MB
	maxOCIPullTotal           = 2 << 20          // 2 MB
	ociTagListTimeout         = 30 * time.Second // whole list, all pages (version dropdown)
	ociTagListPageSize        = 100              // `n` on each tags/list request
	ociTagListMaxPages        = 20               // hard stop for full version listing
	ociCatalogTagListMaxPages = 1                // catalog only needs a tile; one page is enough to pull metadata
	ociIndexMaxVersions       = 50               // newest installable tags for version dropdown
	ociCatalogMaxVersions     = 1                // catalog index carries a single version entry
	ociIndexCacheTTL          = 5 * time.Minute  // reuse OCI synthetic index between loads
	ociIndexHTTPTimeout       = 30 * time.Second // Docker Hub tag pages often exceed a 5s client timeout
	svVersionCore             = `\d+\.\d+\.\d+`
	svId                      = `[a-zA-Z0-9-]+`
	svPrereleaseOpt           = `(?:-` + svId + `(?:\.` + svId + `)*)?`
	svBuildOpt                = `(?:\+` + svId + `(?:\.` + svId + `)*)?`
)

var (
	helmChartRepositoryClusterGVK = schema.GroupVersionResource{
		Group:    "helm.openshift.io",
		Version:  "v1beta1",
		Resource: "helmchartrepositories",
	}
	helmChartRepositoryNamespaceGVK = schema.GroupVersionResource{
		Group:    "helm.openshift.io",
		Version:  "v1beta1",
		Resource: "projecthelmchartrepositories",
	}
	// Same shape as pkg/helm/actions/install_chart.go (svVersionCore + optional
	// prerelease/build). Allows tags like "1.0.0-rc.1", "1.2.3-beta-2"; supply-chain tags such as
	// "25.2.14-metadata" also match semver, so isInstallableOCIChartTag excludes those.

	ociChartVersionTagRe = regexp.MustCompile(`^` + svVersionCore + svPrereleaseOpt + svBuildOpt + `$`)
)

var errInvalidIndexURL = errors.New("invalid index URL")

type InvalidRepo struct {
	Name  string `json:"name"`
	Error string `json:"error"`
}

type helmRepo struct {
	Name       string
	Namespace  string
	URL        *url.URL
	Disabled   bool
	httpClient func() (*http.Client, error)
}

// allowLoopbackTargets is false in production. Tests whose fixture registries
// listen on localhost set it; production code must not.
var allowLoopbackTargets bool

// SetAllowLoopbackTargetsForTest allows localhost and loopback targets for the
// rest of the process. It updates the dial flag that the shared host check
// reads. The actions suite uses it so chartmuseum and zot fixtures can be
// indexed. Production code must not call it.
func SetAllowLoopbackTargetsForTest(allow bool) {
	allowLoopbackTargets = allow
	utils.SetAllowLoopbackDialForTest(allow)
}

// validateRepoURL accepts an http or https repository URL and rejects certain
// addresses.
func validateRepoURL(ctx context.Context, u *url.URL) error {
	switch u.Scheme {
	case "http", "https", "oci":
		if utils.HostDisallowedContext(ctx, u.Hostname()) {
			return utils.ErrDisallowedHost
		}
		return nil
	default:
		return fmt.Errorf("unsupported URL scheme %q: only http and https are allowed", u.Scheme)
	}
}

// httpClient is used for classic Helm index.yaml fetches. Redirects must keep
// an index fetch shape so an index request cannot be steered onto a chart or
// other URL.
func httpClient(tlsConfig *tls.Config) (*http.Client, error) {
	return newHTTPClient(tlsConfig, true)
}

// ociHTTPClient is used for OCI registry tag listing and pulls. Registries
// often redirect blob downloads to a CDN whose path is not index-shaped
// (e.g. Docker Hub → CloudFront), so index-shape enforcement does not apply.
func ociHTTPClient(tlsConfig *tls.Config) (*http.Client, error) {
	return newHTTPClient(tlsConfig, false)
}

func listOCISemVerTags(ctx context.Context, ociRef string, httpClient *http.Client, plainHTTP bool, maxPages int) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, ociTagListTimeout)
	defer cancel()
	repository, err := remote.NewRepository(ociRef)
	if err != nil {
		return nil, fmt.Errorf("failed to create ORAS repository %s: %v", ociRef, err)
	}
	repository.Client = &auth.Client{Client: httpClient}
	repository.PlainHTTP = plainHTTP
	repository.TagListPageSize = ociTagListPageSize
	if maxPages <= 0 {
		maxPages = ociTagListMaxPages
	}
	repository.TagListMaxPages = maxPages

	var semVerTags []*semver.Version

	err = repository.Tags(ctx, "", func(tags []string) error {
		for _, tag := range tags {
			tagVersion, err := semver.StrictNewVersion(strings.ReplaceAll(tag, "_", "+"))
			if err == nil {
				semVerTags = append(semVerTags, tagVersion)
			}
		}
		return nil
	})
	// Page cap is a safety bound, not a hard failure: keep tags already collected
	// so large repos (e.g. Bitnami) still produce an index.
	if err != nil && !(errors.Is(err, errdef.ErrTooManyPages) && len(semVerTags) > 0) {
		return nil, fmt.Errorf("failed to list tags for OCI reference %s: %v", ociRef, err)
	}
	sort.Sort(sort.Reverse(semver.Collection(semVerTags)))
	out := make([]string, len(semVerTags))
	for i, tv := range semVerTags {
		out[i] = tv.String()
	}
	return out, nil
}

type ociIndexCacheEntry struct {
	index *repo.IndexFile
	err   error
	at    time.Time
}

var ociIndexCache sync.Map // key: repository URL string

func cloneIndexFile(src *repo.IndexFile) *repo.IndexFile {
	if src == nil {
		return nil
	}
	out := repo.NewIndexFile()
	out.APIVersion = src.APIVersion
	out.Generated = src.Generated
	for k, vers := range src.Entries {
		cp := make(repo.ChartVersions, len(vers))
		copy(cp, vers)
		out.Entries[k] = cp
	}
	return out
}

func loadCachedOCIIndex(key string) (*repo.IndexFile, error, bool) {
	v, ok := ociIndexCache.Load(key)
	if !ok {
		return nil, nil, false
	}
	entry, ok := v.(ociIndexCacheEntry)
	if !ok || time.Since(entry.at) >= ociIndexCacheTTL {
		ociIndexCache.Delete(key)
		return nil, nil, false
	}
	return cloneIndexFile(entry.index), entry.err, true
}

func storeCachedOCIIndex(key string, index *repo.IndexFile, err error) {
	ociIndexCache.Store(key, ociIndexCacheEntry{
		index: cloneIndexFile(index),
		err:   err,
		at:    time.Now(),
	})
}

func newHTTPClient(tlsConfig *tls.Config, requireIndexRedirect bool) (*http.Client, error) {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	tr := &http.Transport{
		TLSClientConfig: tlsConfig,
		// Check the repository host here. When a proxy is configured, DialContext
		// is invoked for the proxy address, not the repository host. Pinning does
		// not stop a malicious proxy from connecting somewhere else.
		Proxy: func(req *http.Request) (*url.URL, error) {
			if utils.RequestHostDisallowed(req) {
				return nil, utils.ErrDisallowedHost
			}
			return http.ProxyFromEnvironment(req)
		},
		// Resolve once and connect to that address. A second lookup cannot move
		// the connection onto localhost or an unspecified address.
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return utils.DialPinnedContext(ctx, dialer, network, addr)
		},
	}

	client := &http.Client{
		Transport: tr,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= utils.MaxRedirects {
				return fmt.Errorf("stopped after %d redirects", utils.MaxRedirects)
			}
			if utils.RequestHostDisallowed(req) {
				return utils.ErrDisallowedHost
			}
			if utils.HTTPSDowngraded(req) {
				return errors.New("redirect from https to http is not allowed")
			}
			if requireIndexRedirect && utils.FetchShape(req.URL) != "index" {
				return errInvalidIndexURL
			}
			if len(via) > 0 && req.URL.Host != via[0].URL.Host {
				req.Header.Del("Authorization")
			}
			return nil
		},
	}
	return client, nil
}

func (hr helmRepo) OverwrittenRepoName() string {
	if hr.Name == "openshift-helm-charts" {
		return "redhat-helm-repo"
	}
	return ""
}

// limitOCIIndexVersions keeps the newest-first installable tag list bounded.
func limitOCIIndexVersions(tags []string, max int) []string {
	if max <= 0 || len(tags) <= max {
		return tags
	}
	return tags[:max]
}

func isInstallableOCIChartTag(tag string) bool {
	if tag == "" || tag[0] < '0' || tag[0] > '9' {
		return false
	}
	if !ociChartVersionTagRe.MatchString(tag) {
		return false
	}
	// Bitnami and others publish referrer/supply-chain tags that are valid semver
	// (e.g. "25.2.14-metadata") but are not Helm chart packages.
	lower := strings.ToLower(tag)
	for _, suffix := range []string{"-metadata", "-att", ".sig", ".att", ".metadata"} {
		if strings.HasSuffix(lower, suffix) {
			return false
		}
	}
	return true
}

// indexFileURL returns the repository index URL. /index.yaml is recognized on
// the path, so a query string or fragment cannot supply it. A path that
// already ends in /index.yaml is left unchanged.
func indexFileURL(repoURL *url.URL) string {
	u := *repoURL
	if strings.HasSuffix(u.Path, "/index.yaml") {
		return u.String()
	}
	if !strings.HasSuffix(u.Path, "/") {
		u.Path += "/"
	}
	u.Path += "index.yaml"
	u.RawPath = ""
	return u.String()
}

// logOCIIndexError logs a sanitized OCI index failure keyed by repository name
// so signed CDN query params and raw registry URLs never appear in logs.
func logOCIIndexError(repoName, action string, err error) {
	klog.V(4).Infof("%s for repository %q: %v", action, repoName, fetcherr.SanitizeOCIIndexError(err))
}

// getIndexFile builds a synthetic Helm index for an OCI chart repository.
// fullVersions=false is the catalog path: one tag-list page and one version entry
// so tiles appear quickly. fullVersions=true is the version-dropdown path (?repo=).
func getIndexFile(hr helmRepo, fullVersions bool) (*repo.IndexFile, error) {
	cacheKey := ""
	if hr.URL != nil {
		cacheKey = hr.URL.String()
		if fullVersions {
			cacheKey += "#full"
		} else {
			cacheKey += "#catalog"
		}
		if index, err, ok := loadCachedOCIIndex(cacheKey); ok {
			return index, err
		}
	}

	ociRef := strings.TrimPrefix(hr.URL.String(), "oci://")
	httpClient, err := hr.httpClient()
	if err != nil {
		return nil, err
	}
	// Tag listing for public OCI repos (Bitnami/Docker Hub) needs more than 5s per page.
	httpClient.Timeout = ociIndexHTTPTimeout
	regClient, err := registry.NewClient(registry.ClientOptHTTPClient(httpClient))
	if err != nil {
		logOCIIndexError(hr.Name, "failed to create registry client", err)
		serr := fetcherr.SanitizeOCIIndexError(err)
		storeCachedOCIIndex(cacheKey, nil, serr)
		return nil, serr
	}
	maxPages := ociCatalogTagListMaxPages
	maxVersions := ociCatalogMaxVersions
	if fullVersions {
		maxPages = ociTagListMaxPages
		maxVersions = ociIndexMaxVersions
	}
	tags, err := listOCISemVerTags(context.Background(), ociRef, httpClient, false, maxPages)
	if err != nil {
		logOCIIndexError(hr.Name, "failed to list tags", err)
		serr := fetcherr.SanitizeOCIIndexError(err)
		storeCachedOCIIndex(cacheKey, nil, serr)
		return nil, serr
	}
	chartTags := make([]string, 0, len(tags))
	for _, tag := range tags {
		if isInstallableOCIChartTag(tag) {
			chartTags = append(chartTags, tag)
		}
	}
	if len(chartTags) == 0 {
		klog.V(4).Infof("no versions found for repository %q", hr.Name)
		storeCachedOCIIndex(cacheKey, nil, fetcherr.ErrIndexFileNotFound)
		return nil, fetcherr.ErrIndexFileNotFound
	}
	chartTags = limitOCIIndexVersions(chartTags, maxVersions)
	latest := chartTags[0]
	genericClient := registry.NewGenericClient(regClient)
	var totalMu sync.Mutex
	var total int64 = 0 // Track total size of blobs pulled.
	pullResult, err := genericClient.PullGeneric(ociRef+":"+latest, registry.GenericPullOptions{
		// Same allowlist shape as Helm Pull (index/manifest/config); chart layer omitted - not needed for indexing.
		AllowedMediaTypes: []string{
			ocispec.MediaTypeImageIndex,
			ocispec.MediaTypeImageManifest,
			registry.ConfigMediaType,
		},
		PreCopy: func(_ context.Context, desc ocispec.Descriptor) error {
			if desc.MediaType != ocispec.MediaTypeImageIndex && desc.MediaType != ocispec.MediaTypeImageManifest && desc.MediaType != registry.ConfigMediaType {
				return nil
			}
			if desc.Size < 0 || desc.Size > maxOCIBlobSize {
				return fmt.Errorf("blob size %d is out of range", desc.Size)
			}
			totalMu.Lock()
			defer totalMu.Unlock()
			if total+desc.Size > maxOCIPullTotal {
				return fmt.Errorf("total size of blobs pulled %d is greater than maxOCIPullTotal %d", total+desc.Size, maxOCIPullTotal)
			}
			total += desc.Size
			return nil
		},
	})
	if err != nil {
		logOCIIndexError(hr.Name, "failed to pull registry artifact", err)
		serr := fetcherr.SanitizeOCIIndexError(err)
		storeCachedOCIIndex(cacheKey, nil, serr)
		return nil, serr
	}

	var configDescriptor *ocispec.Descriptor
	for i := range pullResult.Descriptors {
		if pullResult.Descriptors[i].MediaType == registry.ConfigMediaType {
			configDescriptor = &pullResult.Descriptors[i]
			break
		}
	}
	if configDescriptor == nil {
		klog.V(4).Infof("OCI artifact for repository %q has no helm config", hr.Name)
		storeCachedOCIIndex(cacheKey, nil, fetcherr.ErrIndexNotOCI)
		return nil, fetcherr.ErrIndexNotOCI
	}
	configData, err := genericClient.GetDescriptorData(pullResult.MemoryStore, *configDescriptor)
	if err != nil {
		logOCIIndexError(hr.Name, "failed to get config data", err)
		storeCachedOCIIndex(cacheKey, nil, fetcherr.ErrIndexNotOCI)
		return nil, fetcherr.ErrIndexNotOCI
	}

	var meta chart.Metadata
	if err := json.Unmarshal(configData, &meta); err != nil {
		logOCIIndexError(hr.Name, "failed to parse helm config", err)
		storeCachedOCIIndex(cacheKey, nil, fetcherr.ErrIndexNotOCI)
		return nil, fetcherr.ErrIndexNotOCI
	}

	chartName := path.Base(hr.URL.Path)
	versions := make(repo.ChartVersions, 0, len(chartTags))
	for _, tag := range chartTags {
		chartURL := fmt.Sprintf("oci://%s:%s", ociRef, tag)
		if tag == latest {
			versions = append(versions, &repo.ChartVersion{
				Metadata: &meta,
				URLs:     []string{chartURL},
				Digest:   pullResult.Manifest.Digest.String(),
			})
			continue
		}
		versions = append(versions, &repo.ChartVersion{
			Metadata: &chart.Metadata{Name: chartName, Version: tag, APIVersion: "v2"},
			URLs:     []string{chartURL},
		})
	}
	index := &repo.IndexFile{
		APIVersion: "v1",
		Entries:    map[string]repo.ChartVersions{chartName: versions},
	}
	storeCachedOCIIndex(cacheKey, index, nil)
	return cloneIndexFile(index), nil
}

// IndexFile returns the repository index. For OCI repos, fullVersions requests
// the fuller tag list used by the version dropdown; false is the fast catalog path.
func (hr helmRepo) IndexFile(fullVersions bool) (*repo.IndexFile, error) {
	var indexFile repo.IndexFile
	httpClient, err := hr.httpClient()
	if err != nil {
		return nil, err
	}
	if hr.URL.Scheme == "oci" {
		return getIndexFile(hr, fullVersions)
	}
	indexURL := indexFileURL(hr.URL)
	httpClient.Timeout = time.Duration(5 * time.Second)
	resp, err := httpClient.Get(indexURL)
	if err != nil {
		klog.V(4).Infof("Helm repository %q index request failed: %v", hr.Name, err)
		if errors.Is(err, utils.ErrDisallowedHost) {
			return nil, utils.ErrDisallowedHost
		}
		if errors.Is(err, errInvalidIndexURL) {
			return nil, errInvalidIndexURL
		}
		return nil, fetcherr.ErrIndexFileNotFound
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, fetcherr.ErrIndexAuthentication
	case http.StatusOK:
	default:
		klog.V(4).Infof("Helm repository %q index request returned HTTP %d", hr.Name, resp.StatusCode)
		return nil, fetcherr.ErrIndexFileNotFound
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxIndexFileSize))
	if err != nil {
		klog.V(4).Infof("Helm repository %q index read failed: %v", hr.Name, err)
		return nil, fetcherr.ErrIndexFileNotFound
	}
	err = yaml.Unmarshal(body, &indexFile)
	if err != nil {
		klog.V(4).Infof("Helm repository %q returned a file that is not a Helm index", hr.Name)
		return nil, fetcherr.ErrIndexNotHelm
	}
	for _, chartVersions := range indexFile.Entries {
		for _, chartVersion := range chartVersions {
			for i, url := range chartVersion.URLs {
				chartVersion.URLs[i], err = repo.ResolveReferenceURL(hr.URL.String(), url)
				if err != nil {
					klog.Errorf("Error resolving chart url for %v: %v", hr, err)
				}
			}
		}
	}

	return &indexFile, nil
}

type HelmRepoGetter interface {
	List(namespace string) ([]*helmRepo, []InvalidRepo, error)
}

type helmRepoGetter struct {
	Client      dynamic.Interface
	CoreClient  corev1.CoreV1Interface
	validateURL func(ctx context.Context, u *url.URL) error
}

func (b helmRepoGetter) unmarshallConfig(repo unstructured.Unstructured, namespace string, isClusterScoped bool) (*helmRepo, error) {
	h := &helmRepo{}
	var caReferenceNamespace, tlsRefNamespace, basicAuthRefNamespace string
	disabled, _, err := unstructured.NestedBool(repo.Object, "spec", "disabled")
	if err != nil {
		return nil, err
	}
	h.Disabled = disabled

	urlValue, _, err := unstructured.NestedString(repo.Object, "spec", "connectionConfig", "url")
	if err != nil {
		return nil, err
	}

	h.URL, err = url.Parse(urlValue)
	if err != nil {
		return nil, err
	}

	if err := b.validateURL(context.Background(), h.URL); err != nil {
		return nil, err
	}

	h.Name, _, err = unstructured.NestedString(repo.Object, "metadata", "name")
	if err != nil {
		return nil, err
	}

	h.Namespace, _, err = unstructured.NestedString(repo.Object, "metadata", "namespace")
	if err != nil {
		return nil, err
	}

	caReference, _, err := unstructured.NestedString(repo.Object, "spec", "connectionConfig", "ca", "name")
	if err != nil {
		return nil, err
	}
	if isClusterScoped {
		caReferenceNamespace = configNamespace
	} else {
		caReferenceNamespace = namespace
	}
	tlsReference, _, err := unstructured.NestedString(repo.Object, "spec", "connectionConfig", "tlsClientConfig", "name")
	if err != nil {
		return nil, err
	}
	if isClusterScoped {
		tlsRefNamespace = configNamespace
	} else {
		tlsRefNamespace = namespace
	}

	basicAuthReference, _, err := unstructured.NestedString(repo.Object, "spec", "connectionConfig", "basicAuthConfig", "name")
	if err != nil {
		return nil, err
	}
	if isClusterScoped {
		basicAuthRefNamespace = configNamespace
	} else {
		basicAuthRefNamespace = namespace
	}

	var rootCAs *x509.CertPool
	if caReference != "" {
		configMap, err := b.CoreClient.ConfigMaps(caReferenceNamespace).Get(context.TODO(), caReference, v1.GetOptions{})
		if err != nil {
			return nil, fmt.Errorf("Failed to GET configmap %s, reason %v", caReference, err)
		}
		caBundleKey := "ca-bundle.crt"
		caCert, found := configMap.Data[caBundleKey]
		if !found {
			return nil, fmt.Errorf("Failed to find %s key in configmap %s", caBundleKey, caReference)
		}
		if caCert != "" {
			rootCAs = x509.NewCertPool()
			if ok := rootCAs.AppendCertsFromPEM([]byte(caCert)); !ok {
				return nil, fmt.Errorf("Failed to append caCert")
			}
		}
	}
	if rootCAs == nil {
		rootCAs, err = x509.SystemCertPool()
		if err != nil {
			return nil, err
		}
	}
	tlsClientConfig := crypto.SecureTLSConfig(&tls.Config{
		RootCAs: rootCAs,
	})
	if tlsReference != "" {
		secret, err := b.CoreClient.Secrets(tlsRefNamespace).Get(context.TODO(), tlsReference, v1.GetOptions{})
		if err != nil {
			return nil, fmt.Errorf("Failed to GET secret %s from %v reason %v", tlsReference, tlsRefNamespace, err)
		}
		tlsCertSecretKey := "tls.crt"
		tlsCert, ok := secret.Data[tlsCertSecretKey]
		if !ok {
			return nil, fmt.Errorf("Failed to find %s key in secret %s", tlsCertSecretKey, tlsReference)
		}
		tlsSecretKey := "tls.key"
		tlsKey, ok := secret.Data[tlsSecretKey]
		if !ok {
			return nil, fmt.Errorf("Failed to find %s key in secret %s", tlsSecretKey, tlsReference)
		}
		if tlsKey != nil && tlsCert != nil {
			cert, err := tls.X509KeyPair(tlsCert, tlsKey)
			if err != nil {
				return nil, err
			}
			tlsClientConfig.Certificates = []tls.Certificate{cert}
		}
	}

	if basicAuthReference != "" {
		if h.URL.Scheme != "https" {
			return nil, fmt.Errorf("Basic authentication requires HTTPS repository for security")
		}
		secret, err := b.CoreClient.Secrets(basicAuthRefNamespace).Get(context.TODO(), basicAuthReference, v1.GetOptions{})
		if err != nil {
			return nil, fmt.Errorf("Failed to GET secret %q from %q reason %v", basicAuthReference, basicAuthRefNamespace, err)
		}
		baUsernameKey := "username"
		baPasswordKey := "password"
		baUsername, found := secret.Data[baUsernameKey]
		if !found {
			return nil, fmt.Errorf("failed to find %q key in secret '%s/%s'", baUsernameKey, basicAuthRefNamespace, basicAuthReference)
		}
		baPassword, found := secret.Data[baPasswordKey]
		if !found {
			return nil, fmt.Errorf("failed to find %q key in secret '%s/%s'", baPasswordKey, basicAuthRefNamespace, basicAuthReference)
		}
		h.URL.User = url.UserPassword(string(baUsername), string(baPassword))
	}

	h.httpClient = func() (*http.Client, error) {
		if h.URL != nil && h.URL.Scheme == "oci" {
			return ociHTTPClient(tlsClientConfig)
		}
		return httpClient(tlsClientConfig)
	}
	return h, nil
}

func (b *helmRepoGetter) processRepoItems(items []unstructured.Unstructured, namespace string, isClusterScoped bool) ([]*helmRepo, []InvalidRepo) {
	var repos []*helmRepo
	var configErrors []InvalidRepo
	for _, item := range items {
		helmConfig, err := b.unmarshallConfig(item, namespace, isClusterScoped)
		if err != nil {
			repoName, found, nameErr := unstructured.NestedString(item.Object, "metadata", "name")
			if nameErr != nil || !found {
				repoName = "<unknown>"
			}
			klog.Errorf("Error unmarshalling repo %v: %v", item, err)
			configErrors = append(configErrors, InvalidRepo{Name: repoName, Error: err.Error()})
			continue
		}
		repos = append(repos, helmConfig)
	}
	return repos, configErrors
}

func (b *helmRepoGetter) List(namespace string) ([]*helmRepo, []InvalidRepo, error) {
	var helmRepos []*helmRepo
	var configErrors []InvalidRepo

	clusterRepos, err := b.Client.Resource(helmChartRepositoryClusterGVK).List(context.TODO(), v1.ListOptions{})
	if err != nil {
		klog.Errorf("Error listing cluster helm chart repositories: %v \nempty repository list will be used", err)
		return helmRepos, configErrors, nil
	}
	repos, errs := b.processRepoItems(clusterRepos.Items, "", true)
	helmRepos = append(helmRepos, repos...)
	configErrors = append(configErrors, errs...)

	if namespace != "" {
		namespaceRepos, err := b.Client.Resource(helmChartRepositoryNamespaceGVK).Namespace(namespace).List(context.TODO(), v1.ListOptions{})
		if err != nil {
			klog.Errorf("Error listing namespace helm chart repositories: %v \nempty repository list will be used", err)
			return helmRepos, configErrors, nil
		}
		repos, errs := b.processRepoItems(namespaceRepos.Items, namespace, false)
		helmRepos = append(helmRepos, repos...)
		configErrors = append(configErrors, errs...)
	}

	return helmRepos, configErrors, nil
}

func NewRepoGetter(client dynamic.Interface, corev1Client corev1.CoreV1Interface) HelmRepoGetter {
	return &helmRepoGetter{
		Client:      client,
		CoreClient:  corev1Client,
		validateURL: validateRepoURL,
	}
}
