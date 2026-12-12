package olm

import (
	"bytes"
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/blang/semver/v4"
	"github.com/operator-framework/operator-registry/alpha/declcfg"
	"github.com/operator-framework/operator-registry/alpha/property"
	"github.com/patrickmn/go-cache"
	utilerrors "k8s.io/apimachinery/pkg/util/errors"
	klog "k8s.io/klog/v2"

	"github.com/openshift/console/pkg/proxy"
)

const (
	cacheExpiration = 24 * time.Hour
	keyPrefix       = "olm:catalog:"
)

type CatalogServiceInterface interface {
	UpdateCatalog(catalogName string, baseURL string) error
	RemoveCatalog(catalogName string)
	GetCatalogItems() ([]ConsoleCatalogItem, error)
	GetCatalogItem(catalogName, packageName string) (*ConsoleCatalogItem, error)
}

// catalogService orchestrates the fetching, caching, and polling of catalog data.
type CatalogService struct {
	cache  *cache.Cache        // thread-safe
	index  map[string]struct{} // catalog name -> struct{}{}
	client CatalogdClientInterface

	LastModified string
}

// cachedCatalog keeps the item list and package index in one cache entry.
type cachedCatalog struct {
	items          []ConsoleCatalogItem // latest version per package
	indexByPackage map[string]int
}

func newCachedCatalog(items []ConsoleCatalogItem) cachedCatalog {
	indexByPackage := make(map[string]int, len(items))
	for i := range items {
		if _, found := indexByPackage[items[i].Name]; !found {
			indexByPackage[items[i].Name] = i
		}
	}
	return cachedCatalog{items: items, indexByPackage: indexByPackage}
}

func getCatalogLastModifiedKey(catalog string) string {
	return keyPrefix + catalog + ":last-modified"
}

func getCatalogItemsKey(catalog string) string {
	return keyPrefix + catalog + ":items"
}

func getCatalogBaseURLKey(catalog string) string {
	return keyPrefix + catalog + ":baseURL"
}

func getCatalogIconKey(catalog, packageName string) string {
	return keyPrefix + catalog + ":icon:" + packageName
}

func NewCatalogService(serviceClient *http.Client, proxyConfig *proxy.Config, cache *cache.Cache) *CatalogService {
	c := &CatalogService{
		cache:  cache,
		index:  make(map[string]struct{}),
		client: NewCatalogdClient(serviceClient, proxyConfig),
	}
	return c
}

func (s *CatalogService) GetMetas(catalog string, r *http.Request) (*http.Response, error) {
	var baseURL string
	baseURLKey := getCatalogBaseURLKey(catalog)
	if cachedBaseURL, ok := s.cache.Get(baseURLKey); ok {
		if baseURL, ok = cachedBaseURL.(string); !ok {
			return nil, fmt.Errorf("cached base URL for catalog %s is not a string", catalog)
		}
	}
	return s.client.FetchMetas(catalog, baseURL, r)
}

// GetPackageIcon retrieves the icon for a package from the cache or fetches it from catalogd.
// Returns the cached icon data, or nil if the package or icon is not found.
func (s *CatalogService) GetPackageIcon(catalog, packageName string) (*CachedIcon, error) {
	iconKey := getCatalogIconKey(catalog, packageName)

	// Check cache first
	if cachedIcon, ok := s.cache.Get(iconKey); ok {
		if icon, ok := cachedIcon.(*CachedIcon); ok {
			klog.V(4).Infof("Cache hit for icon: %s/%s", catalog, packageName)
			return icon, nil
		}
		// Malformed cache entry, remove it
		s.cache.Delete(iconKey)
	}

	// Cache miss - fetch from catalogd
	klog.V(4).Infof("Cache miss for icon: %s/%s, fetching from catalogd", catalog, packageName)

	var baseURL string
	baseURLKey := getCatalogBaseURLKey(catalog)
	if cachedBaseURL, ok := s.cache.Get(baseURLKey); ok {
		if baseURL, ok = cachedBaseURL.(string); !ok {
			return nil, fmt.Errorf("cached base URL for catalog %s is not a string", catalog)
		}
	}

	resp, err := s.client.FetchPackageIcon(catalog, baseURL, packageName)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch package icon: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, nil
	}

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("catalogd request failed with status: %d", resp.StatusCode)
	}

	// Parse the response to extract the package icon
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read response body: %w", err)
	}

	icon, err := s.parsePackageIcon(body)
	if err != nil {
		return nil, err
	}

	if icon == nil {
		// Package found but has no icon
		klog.V(4).Infof("Package %s/%s has no icon", catalog, packageName)
		return nil, nil
	}

	// Cache the icon
	s.cache.Set(iconKey, icon, cacheExpiration)
	klog.V(4).Infof("Cached icon for %s/%s", catalog, packageName)

	return icon, nil
}

// parsePackageIcon extracts icon data from the catalogd metas response.
func (s *CatalogService) parsePackageIcon(body []byte) (*CachedIcon, error) {
	var pkg declcfg.Package

	// The response is a JSON stream, we need to parse the first (and only) package
	reader := io.NopCloser(bytes.NewReader(body))
	if err := declcfg.WalkMetasReader(reader, func(meta *declcfg.Meta, err error) error {
		if err != nil {
			return err
		}
		if meta.Schema == declcfg.SchemaPackage {
			if err := json.Unmarshal(meta.Blob, &pkg); err != nil {
				return fmt.Errorf("failed to unmarshal package: %w", err)
			}
		}
		return nil
	}); err != nil {
		return nil, fmt.Errorf("failed to parse package metadata: %w", err)
	}

	if pkg.Icon == nil || len(pkg.Icon.Data) == 0 {
		return nil, nil
	}

	// Generate ETag from icon data
	hash := md5.Sum(pkg.Icon.Data)
	etag := hex.EncodeToString(hash[:])

	return &CachedIcon{
		Data:         pkg.Icon.Data,
		MediaType:    pkg.Icon.MediaType,
		LastModified: time.Now().UTC().Format(http.TimeFormat),
		ETag:         etag,
	}, nil
}

// Start begins the polling process.
func (s *CatalogService) UpdateCatalog(catalog string, baseURL string) error {
	itemsKey := getCatalogItemsKey(catalog)
	lastModifiedKey := getCatalogLastModifiedKey(catalog)
	baseURLKey := getCatalogBaseURLKey(catalog)
	now := time.Now().UTC().Format(http.TimeFormat)

	// only send last modified time if the catalog is already in the cache
	ifModifiedSince := ""
	if catalogLastMod, exists := s.cache.Get(lastModifiedKey); exists {
		ifModifiedSince = catalogLastMod.(string)
	}

	klog.V(4).Infof("updating catalog %s", catalog)
	resp, err := s.client.FetchAll(catalog, baseURL, ifModifiedSince, cacheExpiration)

	if err != nil {
		// Don't remove cached data on transient network errors (e.g. connection refused).
		// The reconciler will requeue and retry. Stale cached data is preferable
		// to no data, which causes icon 404s for the frontend.
		klog.V(4).Infof("failed to fetch catalog %s: %v (keeping existing cache)", catalog, err)
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		s.RemoveCatalog(catalog)
		return nil
	}

	if resp.StatusCode == http.StatusNotModified {
		return nil
	}

	if resp.StatusCode != http.StatusOK {

		return fmt.Errorf("catalogd request failed with status: %d, %v", resp.StatusCode, resp.Status)
	}

	catalogData, err := s.processCatalog(resp)
	if err != nil {
		// Don't remove cached data on processing errors. The reconciler will
		// requeue and retry. Serving stale data is better than serving nothing.
		klog.V(4).Infof("error processing catalog %s: %v (keeping existing cache)", catalog, err)
		return err
	}

	// update cache
	klog.V(4).Infof("fetched %d packages and %d bundles from catalog %s", len(catalogData.packages), len(catalogData.bundles), catalog)
	catalogItems := CreateConsoleCatalog(catalog, catalogData.packages, catalogData.bundles)
	for i := range catalogItems {
		item := &catalogItems[i]
		item.LifecycleData = catalogData.lifecycleData[item.Name]
		item.Channels = []ConsoleCatalogChannel{}
		item.Versions = sortedVersions(catalogData.versions[item.Name])
		for _, channel := range catalogData.channels[item.Name] {
			versions := map[string]string{}
			for _, entry := range channel.Entries {
				if version, found := catalogData.versions[item.Name][entry.Name]; found {
					versions[entry.Name] = version
				}
			}
			item.Channels = append(item.Channels, ConsoleCatalogChannel{Name: channel.Name, Versions: sortedVersions(versions)})
		}
		sort.Slice(item.Channels, func(i, j int) bool { return item.Channels[i].Name < item.Channels[j].Name })
	}
	klog.V(4).Infof("created %d console catalog items for catalog %s", len(catalogItems), catalog)
	lastModified := resp.Header.Get("Last-Modified")
	if lastModified != "" {
		s.cache.Set(lastModifiedKey, lastModified, cache.NoExpiration)
	}
	s.cache.Set(itemsKey, newCachedCatalog(catalogItems), cacheExpiration)
	s.cache.Set(baseURLKey, baseURL, cache.NoExpiration)
	s.index[catalog] = struct{}{}
	s.LastModified = now
	return nil
}

func (s *CatalogService) RemoveCatalog(catalogName string) {
	itemsKey := getCatalogItemsKey(catalogName)
	lastModifiedKey := getCatalogLastModifiedKey(catalogName)
	baseURLKey := getCatalogBaseURLKey(catalogName)
	s.cache.Delete(itemsKey)
	s.cache.Delete(lastModifiedKey)
	s.cache.Delete(baseURLKey)
	delete(s.index, catalogName)
	s.LastModified = time.Now().UTC().Format(http.TimeFormat)
}

// GetCatalogItems returns the cached catalog items.
func (s *CatalogService) GetCatalogItems() (items []ConsoleCatalogItem, err error) {
	allItems := []ConsoleCatalogItem{}
	errs := []error{}
	for catalog := range s.index {
		itemsKey := getCatalogItemsKey(catalog)
		klog.V(4).Infof("getting catalog items for catalog %s", catalog)
		cacheContent, ok := s.cache.Get(itemsKey)
		if !ok {
			errs = append(errs, fmt.Errorf("cache miss, index out of sync for catalog %s", catalog))
			s.RemoveCatalog(catalog)
			continue
		}

		cachedItems, ok := cacheContent.(cachedCatalog)
		if !ok {
			errs = append(errs, fmt.Errorf("the cache content for catalog %s is not valid; the catalog will be refreshed automatically, retry the request later", catalog))
			s.RemoveCatalog(catalog)
			continue
		}

		klog.V(4).Infof("appending %d catalog items from catalog %s", len(cachedItems.items), catalog)
		allItems = append(allItems, cachedItems.items...)
	}

	err = utilerrors.NewAggregate(errs)
	if err != nil {
		klog.V(4).Infof("error(s) encountered while getting catalog items: %v.", err)
		return nil, err
	}

	klog.V(4).Infof("Returning %d catalog items", len(allItems))
	return allItems, nil
}

// GetCatalogItem returns the cached package item, including all channels and
// versions. It returns a nil item, with no error, if no matching item is found.
func (s *CatalogService) GetCatalogItem(catalogName, packageName string) (*ConsoleCatalogItem, error) {
	itemsKey := getCatalogItemsKey(catalogName)
	cacheContent, ok := s.cache.Get(itemsKey)
	if !ok {
		return nil, nil
	}

	catalog, ok := cacheContent.(cachedCatalog)
	if !ok {
		return nil, fmt.Errorf("the cache content for catalog %s is not valid; the catalog will be refreshed automatically, retry the request later", catalogName)
	}

	i, found := catalog.indexByPackage[packageName]
	if !found {
		return nil, nil
	}
	return &catalog.items[i], nil
}

// sortedVersions returns unique valid semantic versions, newest first.
func sortedVersions(bundleVersions map[string]string) []string {
	unique := make(map[string]struct{}, len(bundleVersions))
	versions := []string{}
	for _, version := range bundleVersions {
		if _, found := unique[version]; !found {
			unique[version] = struct{}{}
			versions = append(versions, version)
		}
	}
	sort.Slice(versions, func(i, j int) bool {
		left, lerr := semver.ParseTolerant(versions[i])
		right, rerr := semver.ParseTolerant(versions[j])
		if lerr != nil || rerr != nil {
			return versions[i] > versions[j]
		}
		if left.EQ(right) {
			return versions[i] > versions[j]
		}
		return left.GT(right)
	})
	return versions
}

type processedCatalog struct {
	packages      []*declcfg.Package
	bundles       []*declcfg.Bundle
	channels      map[string][]declcfg.Channel
	versions      map[string]map[string]string // package -> bundle name -> version
	lifecycleData map[string]json.RawMessage
}

// processCatalog returns the packages, the latest bundle with CSV metadata per
// package, channel membership, valid bundle versions, and lifecycle data.
func (s *CatalogService) processCatalog(resp *http.Response) (*processedCatalog, error) {
	packages := []*declcfg.Package{}
	latestBundles := make(map[string]*declcfg.Bundle)
	latestVersions := make(map[string]semver.Version)
	channels := make(map[string][]declcfg.Channel)
	versions := make(map[string]map[string]string)
	lifecycleData := make(map[string]json.RawMessage)
	if err := declcfg.WalkMetasReader(resp.Body, func(meta *declcfg.Meta, err error) error {
		if err != nil {
			klog.V(4).Infof("error parsing catalog contents: %v", err)
			return err
		}

		switch meta.Schema {
		case declcfg.SchemaPackage:
			pkg, err := s.processPackage(meta.Blob)
			if err != nil {
				klog.V(4).Infof("failed to process package: %v", err)
				return err
			}
			packages = append(packages, pkg)

		case declcfg.SchemaChannel:
			var channel declcfg.Channel
			if err := json.Unmarshal(meta.Blob, &channel); err != nil {
				return fmt.Errorf("failed to unmarshal channel object: %w", err)
			}
			channels[channel.Package] = append(channels[channel.Package], channel)

		case declcfg.SchemaBundle:
			bundle, err := s.processBundle(meta.Blob)
			if err != nil {
				klog.V(4).Infof("failed to process bundle: %v", err)
				return err
			}
			version, err := getBundleVersion(bundle)
			if err != nil {
				klog.Warningf("skipping bundle %q: %v", bundle.Name, err)
				return nil
			}
			// blang/semver does not accept a leading v, but catalog versions may include it.
			parsedVersion, err := semver.Parse(strings.TrimPrefix(version, "v"))
			if err != nil {
				klog.Warningf("skipping bundle %q with invalid version %q: %v", bundle.Name, version, err)
				return nil
			}
			bundleHasMetadata := false
			for _, p := range bundle.Properties {
				if p.Type == property.TypeCSVMetadata {
					bundleHasMetadata = true
					break
				}
			}

			// Use the latest bundle with CSV metadata for the catalog card.
			if bundleHasMetadata {
				if existingVersion, found := latestVersions[bundle.Package]; !found || parsedVersion.GT(existingVersion) {
					latestBundles[bundle.Package] = bundle
					latestVersions[bundle.Package] = parsedVersion
				}
			}
			if versions[bundle.Package] == nil {
				versions[bundle.Package] = make(map[string]string)
			}
			versions[bundle.Package][bundle.Name] = version
		case lifecycleSchema:
			if meta.Package == "" {
				klog.Warning("skipping lifecycle record without a package name")
				return nil
			}
			if _, found := lifecycleData[meta.Package]; found {
				klog.Warningf("ignoring duplicate lifecycle record for package %q", meta.Package)
				return nil
			}
			lifecycleData[meta.Package] = meta.Blob
		}
		return nil
	}); err != nil {
		klog.V(4).Infof("error walking catalog contents: %v", err)
		return nil, err
	}

	bundles := []*declcfg.Bundle{}
	for _, bundle := range latestBundles {
		bundles = append(bundles, bundle)
	}

	return &processedCatalog{packages: packages, bundles: bundles, channels: channels, versions: versions, lifecycleData: lifecycleData}, nil
}

func (s *CatalogService) processPackage(raw json.RawMessage) (*declcfg.Package, error) {
	var pkg declcfg.Package
	if err := json.Unmarshal(raw, &pkg); err != nil {
		return nil, fmt.Errorf("failed to unmarshal package object: %w", err)
	}
	return &pkg, nil
}

func (s *CatalogService) processBundle(raw json.RawMessage) (*declcfg.Bundle, error) {
	var bundle declcfg.Bundle
	if err := json.Unmarshal(raw, &bundle); err != nil {
		return nil, fmt.Errorf("failed to unmarshal bundle object: %w", err)
	}
	return &bundle, nil
}
