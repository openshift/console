package actions

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/openshift/api/helm/v1beta1"
	"github.com/openshift/console/pkg/helm/metrics"
	"helm.sh/helm/v4/pkg/action"
	chart "helm.sh/helm/v4/pkg/chart/v2"
	"helm.sh/helm/v4/pkg/kube"
	"helm.sh/helm/v4/pkg/registry"
	releasev1 "helm.sh/helm/v4/pkg/release/v1"
	kv1 "k8s.io/api/core/v1"
	v1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	corev1client "k8s.io/client-go/kubernetes/typed/core/v1"
	"k8s.io/klog/v2"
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
	svVersionCore     = `\d+\.\d+\.\d+`
	svId              = `[a-zA-Z0-9-]+`
	svPrerelease      = svId + `(?:\.` + svId + `)*`
	svPrereleaseOpt   = `(?:-` + svPrerelease + `)?`
	svBuild           = svId + `(?:\.` + svId + `)*`
	svBuildOpt        = `(?:\+` + svBuild + `)?`
	chartVersionRegex = regexp.MustCompile(`-(` + svVersionCore + svPrereleaseOpt + svBuildOpt + `)\.(?:tgz|tar\.gz)$`)

	dnsLabel    = `[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?`
	hostName    = dnsLabel + `(?:\.` + dnsLabel + `)*\.?`
	ipv6Literal = `\[[0-9A-Fa-f:.]+\]`
	hostPort    = `(?:` + hostName + `|` + ipv6Literal + `)(?::\d+)?`
	ociURLRe    = regexp.MustCompile(`(?i)^oci://` + hostPort)
	httpURLRe   = regexp.MustCompile(`(?i)^https?://` + hostPort + `/.+\.(?:tar\.gz|tgz)$`)
	// OCI content digest: algorithm:encoded (e.g. sha256:<64 hex>).
	ociDigestRe = regexp.MustCompile(`^[a-z0-9]+(?:[+._-][a-z0-9]+)*:[a-zA-Z0-9=_-]+$`)
)

const (
	helmAuthSecretAnnotation = "helm.openshift.io/auth-secret"
)

type RegistryClientSetter interface {
	SetRegistryClient(rc *registry.Client)
}

// IsChartURLWellFormed reports whether a chart URL is syntactically well-formed:
// an oci://<registry>/<path> reference or an http(s)://<host>/<path>.tgz|tar.gz
// archive URL. The archive suffix is checked on the decoded path, so a query
// string or fragment cannot satisfy it. Hosts may be DNS names or IPv4/IPv6
// addresses, including private and cluster-local targets. Localhost and
// loopback are well-formed here but are rejected elsewhere.
func IsChartURLWellFormed(raw string) bool {
	return ociURLRe.MatchString(raw) || httpURLRe.MatchString(extractURL(raw))
}

// extractURL returns an http(s) URL with its query and fragment removed and
// its path decoded.
func extractURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	u.RawQuery = ""
	u.Fragment = ""
	u.ForceQuery = false
	// Clearing RawPath causes the returned string to be decoded.
	u.RawPath = ""
	return u.String()
}

// isOCIDigest reports whether s looks like an OCI content digest (algorithm:encoded).
func isOCIDigest(s string) bool {
	return ociDigestRe.MatchString(strings.TrimSpace(s))
}

// normalizeOCIURL collapses whitespace after '@' in digest refs
// (e.g. oci://registry/chart@ sha256:abc → oci://registry/chart@sha256:abc).
func normalizeOCIURL(raw string) string {
	if !strings.HasPrefix(raw, "oci://") {
		return raw
	}
	i := strings.LastIndex(raw, "@")
	if i < 0 {
		return raw
	}
	digest := strings.TrimSpace(raw[i+1:])
	if !isOCIDigest(digest) {
		return raw
	}
	return raw[:i] + "@" + digest
}

// stripOCIRef removes a trailing OCI tag (:version) or digest (@algo:hex) from a chart URL.
// Optional whitespace after '@' is ignored (common when pasting digests).
func stripOCIRef(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	if i := strings.LastIndex(u.Path, "@"); i >= 0 {
		u.Path = u.Path[:i]
		return u.String()
	}
	if i := strings.LastIndex(u.Path, ":"); i >= 0 {
		u.Path = u.Path[:i]
		return u.String()
	}
	return raw
}

// chartVersionFromURL extracts the chart version or digest from a chart URL.
// For OCI URLs the value is the digest after '@' or the tag after the last ':' in the path:
//
//	oci://registry/repo/chart:1.0.0 -> "1.0.0"
//	oci://registry/repo/chart@sha256:abc... -> "sha256:abc..."
//
// For HTTP(S) archive URLs the version is parsed from the filename using the
// Helm naming convention <name>-<version>.tgz (or .tar.gz):
//
//	https://example.com/charts/argo-cd-9.4.1.tgz -> "9.4.1"
//
// Returns an empty string when no version can be determined.
func chartVersionFromURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}

	switch u.Scheme {
	case "oci":
		if i := strings.LastIndex(u.Path, "@"); i >= 0 {
			return strings.TrimSpace(u.Path[i+1:])
		}
		// OCI ref tag is the segment after the last ':' in the path
		if i := strings.LastIndex(u.Path, ":"); i >= 0 {
			return u.Path[i+1:]
		}
	case "http", "https":
		// Extract the chart version from the filename.
		if i := strings.LastIndex(u.Path, "/"); i >= 0 {
			filename := u.Path[i+1:]
			if ver := chartVersionRegex.FindStringSubmatch(filename); ver != nil {
				return ver[1]
			}
			return ""
		}
	}
	return ""
}

func InstallChart(ns, name, url string, vals map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanUp bool, indexEntry string) (*releasev1.Release, error) {
	var err error
	var chartInfo *ChartInfo
	var cp, chartLocation string
	cmd := action.NewInstall(conf)
	cmd.ServerSideApply = false
	cmd.WaitStrategy = kube.HookOnlyStrategy
	// tlsFiles contain references of files to be removed once the chart
	// operation depending on those files is finished.
	tlsFiles := []*os.File{}
	if indexEntry == "" {
		chartInfo, err = getChartInfoFromChartUrl(url, ns, client, coreClient)
		if err != nil {
			return nil, err
		}
	} else {
		chartInfo = getChartInfoFromIndexEntry(indexEntry, ns, url)
	}

	// Validate the URL before setting up authentication so a rejected URL
	// returns before any temporary TLS files are created.
	if err := validateChartURL(url); err != nil {
		return nil, err
	}

	connectionConfig, isClusterScoped, err := getRepositoryConnectionConfig(chartInfo.RepositoryName, ns, client)
	if err != nil {
		return nil, err
	}

	if isClusterScoped {
		clusterConnectionConfig := connectionConfig.(v1beta1.ConnectionConfig)
		tlsFiles, err = setUpAuthentication(&cmd.ChartPathOptions, &clusterConnectionConfig, coreClient)
		if err != nil {
			return nil, fmt.Errorf("error setting up authentication: %v", err)
		}
	} else {
		namespaceConnectionConfig := connectionConfig.(v1beta1.ConnectionConfigNamespaceScoped)
		tlsFiles, err = setUpAuthenticationProject(&cmd.ChartPathOptions, &namespaceConnectionConfig, coreClient, ns)
		if err != nil {
			return nil, fmt.Errorf("error setting up authentication: %v", err)
		}
	}
	cmd.ReleaseName = name
	chartLocation = url

	cmd.ChartPathOptions.Version = chartInfo.Version
	cp, err = locateChart(&cmd.ChartPathOptions, cmd.GetRegistryClient(), chartLocation)
	if err != nil {
		return nil, fmt.Errorf("error locating chart: %w", err)
	}
	ch, err := loadLocatedChart(cp)
	if err != nil {
		return nil, err
	}

	// Add chart URL as an annotation before installation
	if ch.Metadata == nil {
		ch.Metadata = new(chart.Metadata)
	}
	if ch.Metadata.Annotations == nil {
		ch.Metadata.Annotations = make(map[string]string)
	}
	ch.Metadata.Annotations["chart_url"] = url

	cmd.Namespace = ns
	result, err := cmd.Run(ch, vals)
	if err != nil {
		return nil, err
	}

	rel, ok := result.(*releasev1.Release)
	if !ok {
		return nil, fmt.Errorf("unexpected release type %T", result)
	}

	if ch.Metadata.Name != "" && ch.Metadata.Version != "" {
		metrics.HandleconsoleHelmInstallsTotal(ch.Metadata.Name, ch.Metadata.Version)
	}
	// remove all the tls related files created by this process
	defer func() {
		if fileCleanUp == false {
			return
		}
		for _, f := range tlsFiles {
			os.Remove(f.Name())
		}
	}()
	return rel, nil
}

func InstallChartAsync(ns, name, url string, vals map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanUp bool, indexEntry string) (*kv1.Secret, error) {
	var err error
	var chartInfo *ChartInfo
	var cp, chartLocation string
	cmd := action.NewInstall(conf)
	cmd.ServerSideApply = false
	cmd.WaitStrategy = kube.HookOnlyStrategy
	// tlsFiles contain references of files to be removed once the chart
	// operation depending on those files is finished.
	tlsFiles := []*os.File{}
	if indexEntry == "" {
		chartInfo, err = getChartInfoFromChartUrl(url, ns, client, coreClient)
		if err != nil {
			return nil, err
		}
	} else {
		chartInfo = getChartInfoFromIndexEntry(indexEntry, ns, url)
	}

	// Validate the URL before setting up authentication so a rejected URL
	// returns before any temporary TLS files are created.
	if err := validateChartURL(url); err != nil {
		return nil, err
	}

	connectionConfig, isClusterScoped, err := getRepositoryConnectionConfig(chartInfo.RepositoryName, ns, client)
	if err != nil {
		return nil, err
	}

	if isClusterScoped {
		clusterConnectionConfig := connectionConfig.(v1beta1.ConnectionConfig)
		tlsFiles, err = setUpAuthentication(&cmd.ChartPathOptions, &clusterConnectionConfig, coreClient)
		if err != nil {
			return nil, fmt.Errorf("error setting up authentication: %v", err)
		}
	} else {
		namespaceConnectionConfig := connectionConfig.(v1beta1.ConnectionConfigNamespaceScoped)
		tlsFiles, err = setUpAuthenticationProject(&cmd.ChartPathOptions, &namespaceConnectionConfig, coreClient, ns)
		if err != nil {
			return nil, fmt.Errorf("error setting up authentication: %v", err)
		}
	}
	cmd.ReleaseName = name
	chartLocation = url
	cmd.ChartPathOptions.Version = chartInfo.Version
	cp, err = locateChart(&cmd.ChartPathOptions, cmd.GetRegistryClient(), chartLocation)
	if err != nil {
		return nil, fmt.Errorf("error locating chart: %w", err)
	}
	ch, err := loadLocatedChart(cp)
	if err != nil {
		return nil, err
	}

	// Add chart URL as an annotation before installation
	if ch.Metadata == nil {
		ch.Metadata = new(chart.Metadata)
	}
	if ch.Metadata.Annotations == nil {
		ch.Metadata.Annotations = make(map[string]string)
	}
	ch.Metadata.Annotations["chart_url"] = url

	cmd.Namespace = ns
	go func() {
		_, err := cmd.Run(ch, vals)
		if err == nil {
			if ch.Metadata.Name != "" && ch.Metadata.Version != "" {
				metrics.HandleconsoleHelmInstallsTotal(ch.Metadata.Name, ch.Metadata.Version)
			}
		} else {
			createSecret(ns, name, 1, coreClient, err)
			time.Sleep(15 * time.Second)
			coreClient.Secrets(ns).Delete(context.TODO(), name, v1.DeleteOptions{})
		}

		// remove all the tls related files created by this process
		defer func() {
			if fileCleanUp == false {
				return
			}
			for _, f := range tlsFiles {
				os.Remove(f.Name())
			}
		}()
	}()
	secret, err := getSecret(ns, name, 1, coreClient)
	if err != nil {
		return nil, err
	}
	return &secret, nil
}

// GetUserCredentials gets the username and password from a Secret in namespace with keys "username" and "password"
func GetUserCredentials(coreClient corev1client.CoreV1Interface, ns, secretName string) (*UserCredentials, error) {
	secret, err := coreClient.Secrets(ns).Get(context.TODO(), secretName, v1.GetOptions{})
	if err != nil {
		return nil, fmt.Errorf("failed to get secret %q from namespace %q: %w", secretName, ns, err)
	}
	u, uok := secret.Data[username]
	if !uok {
		return nil, fmt.Errorf("failed to find %q key in secret %q/%q", username, ns, secretName)
	}
	p, pok := secret.Data[password]
	if !pok {
		return nil, fmt.Errorf("failed to find %q key in secret %q/%q", password, ns, secretName)
	}

	return &UserCredentials{
		Username: string(u),
		Password: string(p),
	}, nil
}

// applyBasicAuthFromSecret sets cmd.Username and cmd.Password from a userCredentials and sets the registry client
func applyBasicAuthFromUserCredentials(cmd *action.ChartPathOptions, setter RegistryClientSetter, userCredentials *UserCredentials) (*registry.Client, error) {
	cmd.Username = userCredentials.Username
	cmd.Password = userCredentials.Password
	rc, err := GetOCIRegistry(false, false, userCredentials)
	if err != nil {
		return nil, fmt.Errorf("failed to configure OCI registry client: %w", err)
	}
	setter.SetRegistryClient(rc)
	return rc, nil
}

// addAuthSecretAnnotation adds the auth secret reference to the release annotations via chart metadata.
func addAuthSecretAnnotation(ch *chart.Chart, secretName string) {
	if secretName == "" {
		return
	}
	ch.Metadata.Annotations[helmAuthSecretAnnotation] = secretName
}

// InstallChartFromURL installs a chart from an OCI or direct HTTP(S) chart URL.
// If not provided, version is extracted from the OCI URL tag when applicable.
// basicAuthSecretName names a Secret in ns containing username and password keys for registry auth.
func InstallChartFromURL(ns, name, url string, vals map[string]interface{}, conf *action.Configuration, coreClient corev1client.CoreV1Interface, version, basicAuthSecretName string) (*kv1.Secret, error) {

	url = normalizeOCIURL(url)
	if !IsChartURLWellFormed(url) {
		return nil, fmt.Errorf("invalid chart URL: %s, must be oci:// URL or http(s)://*.tgz", url)
	}
	if err := validateChartURL(url); err != nil {
		return nil, err
	}

	cmd := action.NewInstall(conf)
	cmd.ServerSideApply = false
	cmd.WaitStrategy = kube.HookOnlyStrategy
	cmd.ReleaseName = name
	cmd.Namespace = ns

	// OCI pulls use conf.RegistryClient when set; the getter does not merge ChartPathOptions username/password
	// onto that client. Rebuild the client with basic auth when credentials are supplied.
	if basicAuthSecretName != "" {
		userCredentials, err := GetUserCredentials(coreClient, ns, basicAuthSecretName)
		if err != nil {
			return nil, err
		}
		if _, err := applyBasicAuthFromUserCredentials(&cmd.ChartPathOptions, cmd, userCredentials); err != nil {
			return nil, err
		}
	}

	// Set version so LocateChart (and Helm OCI) resolve the correct chart tag; matches InstallChart behavior.
	version = strings.TrimSpace(version)
	if version == "" {
		version = chartVersionFromURL(url)
	}
	if strings.HasPrefix(url, "oci://") {
		if isOCIDigest(version) {
			// Helm resolves digests from the OCI reference (@sha256:...), not ChartPathOptions.Version.
			// Rebuild without whitespace that may appear after '@' when pasting digests.
			url = stripOCIRef(url) + "@" + version
			version = ""
		} else if version != "" {
			// Remove tag from OCI URLs; LocateChart uses ChartPathOptions.Version to resolve the tag.
			url = strings.TrimSuffix(url, ":"+version)
		}
	}
	cmd.ChartPathOptions.Version = version

	cp, err := locateChart(&cmd.ChartPathOptions, cmd.GetRegistryClient(), url)
	if err != nil {
		return nil, fmt.Errorf("error locating chart: %w", err)
	}
	ch, err := loadLocatedChart(cp)
	if err != nil {
		return nil, err
	}

	// Add chart URL as an annotation before installation
	if ch.Metadata == nil {
		ch.Metadata = &chart.Metadata{}
	}
	if ch.Metadata.Annotations == nil {
		ch.Metadata.Annotations = make(map[string]string)
	}
	ch.Metadata.Annotations["chart_url"] = url
	ch.Metadata.Annotations["installation"] = "url_install"
	addAuthSecretAnnotation(ch, basicAuthSecretName)
	go func() {
		_, err := cmd.Run(ch, vals)
		if err == nil {
			klog.Infof("Successfully installed chart from URL %s as release %s/%s", url, ns, name)
			if ch.Metadata.Name != "" && ch.Metadata.Version != "" {
				metrics.HandleconsoleHelmInstallsTotal(ch.Metadata.Name, ch.Metadata.Version)
			}
		} else {
			klog.Errorf("Failed to install chart from URL %s as release %s/%s: %v", url, ns, name, err)
			if secretErr := createSecret(ns, name, 1, coreClient, err); secretErr != nil {
				klog.Errorf("Failed to create error-tracking secret for release %s/%s: %v", ns, name, secretErr)
			}
			time.Sleep(15 * time.Second)
			coreClient.Secrets(ns).Delete(context.TODO(), name, v1.DeleteOptions{})
		}
	}()
	secret, err := getSecret(ns, name, 1, coreClient)
	if err != nil {
		return nil, err
	}
	return &secret, nil
}
