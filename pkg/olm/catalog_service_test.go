package olm

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	operatorsv1alpha1 "github.com/operator-framework/api/pkg/operators/v1alpha1"
	"github.com/operator-framework/operator-registry/alpha/declcfg"
	"github.com/operator-framework/operator-registry/alpha/property"
	"github.com/patrickmn/go-cache"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// compatibleCSVMetadata declares the AllNamespaces install mode so bundles
// pass the isOLMv1Compatible check, with additional fields merged in.
func compatibleCSVMetadata(extra string) json.RawMessage {
	metadata := `{"installModes":[{"type":"AllNamespaces","supported":true}]`
	if extra != "" {
		metadata += "," + extra
	}
	return json.RawMessage(metadata + "}")
}

type mockCatalogdClient struct {
	packages         []declcfg.Package
	bundles          []declcfg.Bundle
	metas            []json.RawMessage
	packageIconMap   map[string]*declcfg.Package // packageName -> package with icon
	err              error
	fetchCode        int
	fetchPackageErr  error
	fetchPackageCode int
}

func (m *mockCatalogdClient) FetchMetas(catalog string, baseURL string, r *http.Request) (*http.Response, error) {
	// This mock implementation is not used in these tests, but required by the interface
	return nil, fmt.Errorf("FetchMetas not implemented in mock")
}

func (m *mockCatalogdClient) FetchPackageIcon(catalog, baseURL, packageName string) (*http.Response, error) {
	if m.fetchPackageErr != nil {
		return nil, m.fetchPackageErr
	}

	if m.fetchPackageCode == http.StatusNotFound {
		return &http.Response{
			StatusCode: http.StatusNotFound,
			Body:       io.NopCloser(bytes.NewReader([]byte{})),
		}, nil
	}

	pkg, ok := m.packageIconMap[packageName]
	if !ok {
		return &http.Response{
			StatusCode: http.StatusNotFound,
			Body:       io.NopCloser(bytes.NewReader([]byte{})),
		}, nil
	}

	var buf bytes.Buffer
	encoder := json.NewEncoder(&buf)
	pkgMap := map[string]any{
		"schema":         declcfg.SchemaPackage,
		"name":           pkg.Name,
		"defaultChannel": pkg.DefaultChannel,
		"icon":           pkg.Icon,
	}
	if err := encoder.Encode(pkgMap); err != nil {
		return nil, err
	}

	return &http.Response{
		StatusCode: http.StatusOK,
		Body:       io.NopCloser(bytes.NewReader(buf.Bytes())),
	}, nil
}

func (m *mockCatalogdClient) FetchAll(catalog, baseURL, ifNotModifiedSince string, maxAge time.Duration) (*http.Response, error) {
	if m.err != nil {
		return nil, m.err
	}
	if m.fetchCode != 0 {
		return &http.Response{
			StatusCode: m.fetchCode,
			Status:     http.StatusText(m.fetchCode),
			Body:       io.NopCloser(bytes.NewReader(nil)),
		}, nil
	}

	var buf bytes.Buffer
	encoder := json.NewEncoder(&buf)

	for _, meta := range m.metas {
		if err := encoder.Encode(meta); err != nil {
			return nil, err
		}
	}

	// Write packages - Meta.MarshalJSON expands the blob, so we create the structure directly
	for _, pkg := range m.packages {
		// Create a map that includes the schema field and all package fields
		pkgMap := map[string]any{
			"schema":         declcfg.SchemaPackage,
			"name":           pkg.Name,
			"defaultChannel": pkg.DefaultChannel,
			"description":    pkg.Description,
			"icon":           pkg.Icon,
		}
		if err := encoder.Encode(pkgMap); err != nil {
			return nil, err
		}
	}

	// Write bundles
	for _, bundle := range m.bundles {
		bundleMap := map[string]any{
			"schema":     declcfg.SchemaBundle,
			"name":       bundle.Name,
			"package":    bundle.Package,
			"image":      bundle.Image,
			"properties": bundle.Properties,
		}
		if err := encoder.Encode(bundleMap); err != nil {
			return nil, err
		}
	}

	header := http.Header{}
	header.Set("Last-Modified", time.Now().UTC().Format(http.TimeFormat))
	header.Set("Content-Type", "application/json")

	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     header,
		Body:       io.NopCloser(bytes.NewReader(buf.Bytes())),
	}, nil
}

func TestMockCatalogdClient(t *testing.T) {
	csvMetadata, err := json.Marshal(property.CSVMetadata{
		DisplayName: "Test Bundle",
		Description: "This is a test bundle.",
	})
	require.NoError(t, err)

	packages := []declcfg.Package{{Name: "test-package"}}
	bundles := []declcfg.Bundle{{
		Name:    "test-bundle",
		Package: "test-package",
		Properties: []property.Property{
			{
				Type:  property.TypeCSVMetadata,
				Value: csvMetadata,
			},
		},
	}}

	client := &mockCatalogdClient{
		packages: packages,
		bundles:  bundles,
	}

	resp, err := client.FetchAll("test-catalog", "", "", 0)
	require.NoError(t, err)
	defer resp.Body.Close()

	// Verify the response can be parsed by WalkMetasReader
	packagesFound := []*declcfg.Package{}
	bundlesFound := []*declcfg.Bundle{}

	err = declcfg.WalkMetasReader(resp.Body, func(meta *declcfg.Meta, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}

		switch meta.Schema {
		case declcfg.SchemaPackage:
			var pkg declcfg.Package
			if err := json.Unmarshal(meta.Blob, &pkg); err != nil {
				return err
			}
			packagesFound = append(packagesFound, &pkg)
		case declcfg.SchemaBundle:
			var bundle declcfg.Bundle
			if err := json.Unmarshal(meta.Blob, &bundle); err != nil {
				return err
			}
			bundlesFound = append(bundlesFound, &bundle)
		}
		return nil
	})

	require.NoError(t, err)
	assert.Len(t, packagesFound, 1)
	assert.Len(t, bundlesFound, 1)
	assert.Equal(t, "test-package", packagesFound[0].Name)
	assert.Equal(t, "test-bundle", bundlesFound[0].Name)
	assert.Equal(t, "test-package", bundlesFound[0].Package)
}

func TestNewCatalogService(t *testing.T) {
	c := cache.New(5*time.Minute, 10*time.Minute)
	service := NewCatalogService(&http.Client{}, nil, c)

	assert.NotNil(t, service)
	assert.Equal(t, c, service.cache)
	assert.NotNil(t, service.client)
}

func TestUpdateCatalog(t *testing.T) {
	t.Run("should update cache with fetched data", func(t *testing.T) {
		csvMetadata, err := json.Marshal(property.CSVMetadata{
			DisplayName: "Test Bundle",
			Description: "This is a test bundle.",
			InstallModes: []operatorsv1alpha1.InstallMode{
				{Type: operatorsv1alpha1.InstallModeTypeAllNamespaces, Supported: true},
			},
		})
		require.NoError(t, err)
		packages := []declcfg.Package{{Name: "test-package"}}
		bundles := []declcfg.Bundle{
			{
				Name:    "test-bundle.v0.5.0",
				Package: "test-package",
				Properties: []property.Property{
					{Type: property.TypePackage, Value: json.RawMessage(`{"packageName":"test-package","version":"0.5.0"}`)},
				},
			},
			{
				Name:    "test-bundle.v1.0.0",
				Package: "test-package",
				Properties: []property.Property{
					{Type: property.TypeCSVMetadata, Value: csvMetadata},
					{Type: property.TypePackage, Value: json.RawMessage(`{"packageName":"test-package","version":"1.0.0"}`)},
				},
			},
			{
				Name:    "test-bundle.v2.0.0",
				Package: "test-package",
				Properties: []property.Property{
					{Type: property.TypeCSVMetadata, Value: csvMetadata},
					{Type: property.TypePackage, Value: json.RawMessage(`{"packageName":"test-package","version":"2.0.0"}`)},
				},
			},
		}
		client := &mockCatalogdClient{
			packages: packages,
			bundles:  bundles,
		}

		c := cache.New(5*time.Minute, 10*time.Minute)
		service := &CatalogService{
			cache:  c,
			client: client,
			index:  make(map[string]struct{}),
		}

		err = service.UpdateCatalog("test-catalog", "")
		require.NoError(t, err)

		items, found := c.Get("olm:catalog:test-catalog:items")
		assert.True(t, found)
		require.NotEmpty(t, items)
		cachedItems, ok := items.(cachedCatalog)
		require.True(t, ok)
		assert.Equal(t, "2.0.0", cachedItems.items[0].Version)
		assert.Nil(t, cachedItems.items[0].LifecycleData)
		assert.NotNil(t, service.LastModified)
	})

	t.Run("should return error on fetch failure", func(t *testing.T) {
		client := &mockCatalogdClient{
			err: fmt.Errorf("fetch failed"),
		}
		c := cache.New(5*time.Minute, 10*time.Minute)
		service := &CatalogService{
			cache:  c,
			client: client,
			index:  make(map[string]struct{}),
		}

		err := service.UpdateCatalog("test-catalog", "")
		assert.Error(t, err)
	})

	t.Run("should preserve existing cache on fetch failure", func(t *testing.T) {
		c := cache.New(5*time.Minute, 10*time.Minute)
		// Pre-populate cache with existing data
		existingItems := []ConsoleCatalogItem{{Name: "existing-item", Catalog: "test-catalog"}}
		c.Set(getCatalogItemsKey("test-catalog"), newCachedCatalog(existingItems), cache.DefaultExpiration)
		c.Set(getCatalogBaseURLKey("test-catalog"), "http://catalogd.test", cache.NoExpiration)
		c.Set(getCatalogLastModifiedKey("test-catalog"), "Thu, 01 Jan 2026 00:00:00 GMT", cache.NoExpiration)

		client := &mockCatalogdClient{
			err: fmt.Errorf("connection refused"),
		}
		service := &CatalogService{
			cache:  c,
			client: client,
			index:  map[string]struct{}{"test-catalog": {}},
		}

		err := service.UpdateCatalog("test-catalog", "http://catalogd.test")
		assert.Error(t, err)

		// Verify existing cache data is still intact
		items, found := c.Get(getCatalogItemsKey("test-catalog"))
		assert.True(t, found, "cached items should be preserved on transient error")
		assert.Equal(t, newCachedCatalog(existingItems), items)

		baseURL, found := c.Get(getCatalogBaseURLKey("test-catalog"))
		assert.True(t, found, "cached baseURL should be preserved on transient error")
		assert.Equal(t, "http://catalogd.test", baseURL)

		_, found = c.Get(getCatalogLastModifiedKey("test-catalog"))
		assert.True(t, found, "cached last-modified should be preserved on transient error")

		// Verify index is still intact
		_, inIndex := service.index["test-catalog"]
		assert.True(t, inIndex, "catalog should remain in index on transient error")
	})
}

func TestUpdateCatalogLatestVersion(t *testing.T) {
	csvMetadata, err := json.Marshal(property.CSVMetadata{
		InstallModes: []operatorsv1alpha1.InstallMode{
			{Type: operatorsv1alpha1.InstallModeTypeAllNamespaces, Supported: true},
		},
	})
	require.NoError(t, err)

	tests := []struct {
		name     string
		versions []string
		want     string
	}{
		{
			name:     "newer version follows older version",
			versions: []string{"3.62.0", "4.8.0"},
			want:     "4.8.0",
		},
		{
			name:     "older version follows newer version",
			versions: []string{"4.8.0", "3.62.0"},
			want:     "4.8.0",
		},
		{
			name:     "numeric version ordering",
			versions: []string{"4.9.0", "4.10.0", "4.8.0"},
			want:     "4.10.0",
		},
		{
			name:     "release follows prerelease",
			versions: []string{"4.8.0-rc.1", "4.8.0"},
			want:     "4.8.0",
		},
		{
			name:     "prerelease follows release",
			versions: []string{"4.8.0", "4.8.0-rc.1"},
			want:     "4.8.0",
		},
		{
			name:     "prefixed versions",
			versions: []string{"v3.62.0", "v4.8.0"},
			want:     "v4.8.0",
		},
		{
			name:     "mixed version prefixes",
			versions: []string{"v3.62.0", "4.8.0"},
			want:     "4.8.0",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			bundles := make([]declcfg.Bundle, 0, len(tt.versions))
			for _, version := range tt.versions {
				packageProperty, err := json.Marshal(property.Package{
					PackageName: "rhacs-operator",
					Version:     version,
				})
				require.NoError(t, err)
				bundles = append(bundles, declcfg.Bundle{
					Name:    "rhacs-operator." + version,
					Package: "rhacs-operator",
					Properties: []property.Property{
						{Type: property.TypeCSVMetadata, Value: csvMetadata},
						{Type: property.TypePackage, Value: packageProperty},
					},
				})
			}

			service := &CatalogService{
				cache: cache.New(cache.NoExpiration, 0),
				client: &mockCatalogdClient{
					packages: []declcfg.Package{{Name: "rhacs-operator"}},
					bundles:  bundles,
				},
				index: make(map[string]struct{}),
			}

			require.NoError(t, service.UpdateCatalog("test-catalog", ""))
			items, err := service.GetCatalogItems()
			require.NoError(t, err)
			require.Len(t, items, 1)
			assert.Equal(t, tt.want, items[0].Version)
			assert.Equal(t, "test-catalog/rhacs-operator/rhacs-operator."+tt.want, items[0].ID)
		})
	}
}

func TestUpdateCatalogStatusResponses(t *testing.T) {
	tests := []struct {
		name      string
		status    int
		wantError bool
		removed   bool
	}{
		{name: "not modified preserves the cached index", status: http.StatusNotModified},
		{name: "not found removes the cached index", status: http.StatusNotFound, removed: true},
		{name: "server error preserves the cached index", status: http.StatusInternalServerError, wantError: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			items := []ConsoleCatalogItem{{Name: "test-package", Catalog: "test-catalog"}}
			lastModified := "Thu, 01 Jan 2026 00:00:00 GMT"
			c := cache.New(cache.NoExpiration, 0)
			c.Set(getCatalogItemsKey("test-catalog"), newCachedCatalog(items), cache.NoExpiration)
			c.Set(getCatalogLastModifiedKey("test-catalog"), lastModified, cache.NoExpiration)
			c.Set(getCatalogBaseURLKey("test-catalog"), "http://catalogd.test", cache.NoExpiration)
			service := NewCatalogService(&http.Client{}, nil, c)
			service.client = &mockCatalogdClient{fetchCode: tt.status}
			service.index["test-catalog"] = struct{}{}
			service.LastModified = lastModified

			err := service.UpdateCatalog("test-catalog", "http://catalogd.test")
			if tt.wantError {
				require.ErrorContains(t, err, "catalogd request failed with status: 500")
			} else {
				require.NoError(t, err)
			}
			item, err := service.GetCatalogItem("test-catalog", "test-package")
			require.NoError(t, err)
			if tt.removed {
				assert.Nil(t, item)
				assert.NotContains(t, service.index, "test-catalog")
				for _, key := range []string{getCatalogItemsKey("test-catalog"), getCatalogBaseURLKey("test-catalog"), getCatalogLastModifiedKey("test-catalog")} {
					_, found := c.Get(key)
					assert.False(t, found, "catalog entry %q should be removed", key)
				}
			} else {
				assert.Equal(t, &items[0], item)
				assert.Contains(t, service.index, "test-catalog")
				assert.Equal(t, lastModified, service.LastModified)
				validator, found := c.Get(getCatalogLastModifiedKey("test-catalog"))
				require.True(t, found)
				assert.Equal(t, lastModified, validator)
			}
		})
	}
}

func TestUpdateCatalogInvalidVersions(t *testing.T) {
	type testCase struct {
		name       string
		properties []property.Property
	}
	tests := []testCase{
		{name: "missing package property"},
		{name: "invalid package property", properties: []property.Property{{Type: property.TypePackage, Value: json.RawMessage(`{"version":42}`)}}},
	}
	for _, version := range []string{"invalid", "v1.0.0", "1.0", ""} {
		tests = append(tests, testCase{name: "invalid version " + version, properties: []property.Property{property.MustBuildPackage("test-package", version)}})
	}
	for _, tt := range tests {
		for _, cached := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s (cached %t)", tt.name, cached), func(t *testing.T) {
				c := cache.New(cache.NoExpiration, 0)
				service := NewCatalogService(&http.Client{}, nil, c)
				lastModified := "Thu, 01 Jan 2026 00:00:00 GMT"
				if cached {
					c.Set(getCatalogItemsKey("test-catalog"), newCachedCatalog([]ConsoleCatalogItem{{Name: "stale-package"}}), cache.NoExpiration)
					c.Set(getCatalogLastModifiedKey("test-catalog"), lastModified, cache.NoExpiration)
					service.index["test-catalog"] = struct{}{}
					service.LastModified = lastModified
				}
				client := &mockCatalogdClient{
					packages: []declcfg.Package{{Name: "test-package"}, {Name: "other-package"}},
					bundles: []declcfg.Bundle{
						{Name: "valid-bundle", Package: "test-package", Properties: []property.Property{
							property.MustBuildPackage("test-package", "1.0.0"),
							{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata("")},
						}},
						{Name: "invalid-bundle", Package: "test-package", Properties: append(append([]property.Property{}, tt.properties...), property.Property{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata("")})},
						{Name: "invalid-bundle-without-metadata", Package: "test-package", Properties: tt.properties},
						{Name: "other-bundle", Package: "other-package", Properties: []property.Property{
							property.MustBuildPackage("other-package", "2.0.0"),
							{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata("")},
						}},
					},
				}
				service.client = client

				require.NoError(t, service.UpdateCatalog("test-catalog", "http://new-catalogd.test"))

				items, err := service.GetCatalogItems()
				require.NoError(t, err)
				require.Len(t, items, 2)
				assert.Equal(t, "test-package", items[0].Name)
				assert.Equal(t, "1.0.0", items[0].Version)
				assert.Equal(t, "other-package", items[1].Name)
				assert.Equal(t, "2.0.0", items[1].Version)
				item, err := service.GetCatalogItem("test-catalog", "stale-package")
				require.NoError(t, err)
				assert.Nil(t, item)
				baseURL, found := c.Get(getCatalogBaseURLKey("test-catalog"))
				require.True(t, found)
				assert.Equal(t, "http://new-catalogd.test", baseURL)
				validator, found := c.Get(getCatalogLastModifiedKey("test-catalog"))
				require.True(t, found)
				assert.NotEqual(t, lastModified, validator)
				assert.NotEmpty(t, service.LastModified)
				assert.NotEqual(t, lastModified, service.LastModified)
			})
		}
	}
}

func TestUpdateCatalogLifecycleData(t *testing.T) {
	lifecycle := json.RawMessage(`{"schema":"io.openshift.operators.lifecycles.v1alpha1","package":"test-package","versions":[{"name":"1.0","platformCompatibility":[{"name":"openshift","versions":["4.18"]}],"phases":[{"name":"Full support","startDate":"2026-01-01","endDate":"2027-01-01"}]}],"extra":{"preserved":true}}`)
	otherLifecycle := json.RawMessage(`{"schema":"io.openshift.operators.lifecycles.v1alpha1","package":"test-package","versions":[{"name":"2.0"}]}`)
	client := &mockCatalogdClient{
		packages: []declcfg.Package{{Name: "test-package"}, {Name: "without-lifecycle"}},
		metas:    []json.RawMessage{lifecycle},
	}
	for _, pkg := range client.packages {
		client.bundles = append(client.bundles, declcfg.Bundle{
			Name:    pkg.Name + ".v1.0.0",
			Package: pkg.Name,
			Properties: []property.Property{
				property.MustBuildPackage(pkg.Name, "1.0.0"),
				{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata("")},
			},
		})
	}
	service := NewCatalogService(&http.Client{}, nil, cache.New(cache.NoExpiration, 0))
	service.client = client
	require.NoError(t, service.UpdateCatalog("test-catalog", ""))
	client.metas = []json.RawMessage{otherLifecycle}
	require.NoError(t, service.UpdateCatalog("other-catalog", ""))

	for catalog, want := range map[string]json.RawMessage{"test-catalog": lifecycle, "other-catalog": otherLifecycle} {
		t.Run(catalog, func(t *testing.T) {
			item, err := service.GetCatalogItem(catalog, "test-package")
			require.NoError(t, err)
			require.NotNil(t, item)
			assert.JSONEq(t, string(want), string(item.LifecycleData))
			item, err = service.GetCatalogItem(catalog, "without-lifecycle")
			require.NoError(t, err)
			require.NotNil(t, item)
			assert.Nil(t, item.LifecycleData)
		})
	}
	items, err := service.GetCatalogItems()
	require.NoError(t, err)
	require.Len(t, items, 4)

	client.fetchCode = http.StatusNotModified
	require.NoError(t, service.UpdateCatalog("test-catalog", ""))
	item, err := service.GetCatalogItem("test-catalog", "test-package")
	require.NoError(t, err)
	require.NotNil(t, item)
	assert.JSONEq(t, string(lifecycle), string(item.LifecycleData))

	client.fetchCode = 0
	require.NoError(t, service.UpdateCatalog("test-catalog", ""))
	updatedItem, err := service.GetCatalogItem("test-catalog", "test-package")
	require.NoError(t, err)
	require.NotNil(t, updatedItem)
	assert.JSONEq(t, string(otherLifecycle), string(updatedItem.LifecycleData))
	assert.JSONEq(t, string(lifecycle), string(item.LifecycleData))

	client.metas = nil
	require.NoError(t, service.UpdateCatalog("test-catalog", ""))
	updatedItem, err = service.GetCatalogItem("test-catalog", "test-package")
	require.NoError(t, err)
	require.NotNil(t, updatedItem)
	assert.Nil(t, updatedItem.LifecycleData)
}

func TestUpdateCatalogInvalidLifecycleData(t *testing.T) {
	lifecycle := json.RawMessage(`{"schema":"io.openshift.operators.lifecycles.v1alpha1","package":"test-package","versions":[{"name":"2.0"}]}`)
	duplicateLifecycle := json.RawMessage(`{"schema":"io.openshift.operators.lifecycles.v1alpha1","package":"test-package","versions":[{"name":"3.0"}]}`)
	otherLifecycle := json.RawMessage(`{"schema":"io.openshift.operators.lifecycles.v1alpha1","package":"other-package","versions":[{"name":"2.0"}]}`)
	tests := []struct {
		name  string
		metas []json.RawMessage
		want  json.RawMessage
	}{
		{name: "missing package", metas: []json.RawMessage{json.RawMessage(`{"schema":"io.openshift.operators.lifecycles.v1alpha1"}`)}},
		{name: "duplicate package", metas: []json.RawMessage{lifecycle, duplicateLifecycle}, want: lifecycle},
	}
	for _, tt := range tests {
		for _, cached := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s (cached %t)", tt.name, cached), func(t *testing.T) {
				c := cache.New(cache.NoExpiration, 0)
				service := NewCatalogService(&http.Client{}, nil, c)
				if cached {
					c.Set(getCatalogItemsKey("test-catalog"), newCachedCatalog([]ConsoleCatalogItem{{Name: "test-package", Version: "1.0.0"}}), cache.NoExpiration)
					service.index["test-catalog"] = struct{}{}
				}
				client := &mockCatalogdClient{
					packages: []declcfg.Package{{Name: "test-package"}, {Name: "other-package"}},
					metas:    append(append([]json.RawMessage{}, tt.metas...), otherLifecycle),
				}
				for _, pkg := range client.packages {
					client.bundles = append(client.bundles, declcfg.Bundle{
						Name:    pkg.Name + ".v2.0.0",
						Package: pkg.Name,
						Properties: []property.Property{
							property.MustBuildPackage(pkg.Name, "2.0.0"),
							{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata("")},
						},
					})
				}
				service.client = client

				require.NoError(t, service.UpdateCatalog("test-catalog", ""))

				items, err := service.GetCatalogItems()
				require.NoError(t, err)
				require.Len(t, items, 2)
				item, err := service.GetCatalogItem("test-catalog", "test-package")
				require.NoError(t, err)
				require.NotNil(t, item)
				assert.Equal(t, "2.0.0", item.Version)
				if tt.want == nil {
					assert.Nil(t, item.LifecycleData)
				} else {
					assert.JSONEq(t, string(tt.want), string(item.LifecycleData))
				}
				item, err = service.GetCatalogItem("test-catalog", "other-package")
				require.NoError(t, err)
				require.NotNil(t, item)
				assert.JSONEq(t, string(otherLifecycle), string(item.LifecycleData))
			})
		}
	}
}

func TestGetCatalogItems(t *testing.T) {
	c := cache.New(5*time.Minute, 10*time.Minute)
	items := []ConsoleCatalogItem{{Name: "test-item"}}
	c.Set(getCatalogItemsKey("test-catalog"), newCachedCatalog(items), cache.DefaultExpiration)

	now := time.Now()
	service := &CatalogService{
		cache:        c,
		index:        map[string]struct{}{"test-catalog": {}},
		LastModified: now.UTC().Format(http.TimeFormat),
	}

	t.Run("should return items from cache", func(t *testing.T) {
		returnedItems, err := service.GetCatalogItems()

		assert.Nil(t, err)
		assert.Equal(t, items, returnedItems)
	})

	t.Run("should return items if cache is stale", func(t *testing.T) {
		req := httptest.NewRequest("GET", "/", nil)
		lastModified, _ := time.Parse(http.TimeFormat, service.LastModified)
		newLastModified := lastModified.Add(-1 * time.Hour)
		req.Header.Set("If-Modified-Since", newLastModified.UTC().Format(http.TimeFormat))
		returnedItems, err := service.GetCatalogItems()

		assert.Nil(t, err)
		assert.Equal(t, items, returnedItems)
	})
}

func TestGetCatalogItem(t *testing.T) {
	items := []ConsoleCatalogItem{
		{Name: "first-package", Catalog: "test-catalog"},
		{Name: "middle-package", Catalog: "test-catalog"},
		{Name: "last-package", Catalog: "test-catalog"},
	}
	otherItems := []ConsoleCatalogItem{{Name: "first-package", Catalog: "other-catalog"}}
	tests := []struct {
		name        string
		catalogName string
		packageName string
		want        *ConsoleCatalogItem
		wantError   bool
	}{
		{name: "first package", catalogName: "test-catalog", packageName: "first-package", want: &items[0]},
		{name: "middle package", catalogName: "test-catalog", packageName: "middle-package", want: &items[1]},
		{name: "last package", catalogName: "test-catalog", packageName: "last-package", want: &items[2]},
		{name: "same package in another catalog", catalogName: "other-catalog", packageName: "first-package", want: &otherItems[0]},
		{name: "missing package", catalogName: "test-catalog", packageName: "missing-package"},
		{name: "missing catalog", catalogName: "missing-catalog", packageName: "first-package"},
		{name: "empty catalog", catalogName: "empty-catalog", packageName: "first-package"},
		{name: "malformed cache", catalogName: "malformed-catalog", packageName: "first-package", wantError: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := cache.New(5*time.Minute, 10*time.Minute)
			c.Set(getCatalogItemsKey("test-catalog"), newCachedCatalog(items), cache.NoExpiration)
			c.Set(getCatalogItemsKey("other-catalog"), newCachedCatalog(otherItems), cache.NoExpiration)
			c.Set(getCatalogItemsKey("empty-catalog"), newCachedCatalog([]ConsoleCatalogItem{}), cache.NoExpiration)
			c.Set(getCatalogItemsKey("malformed-catalog"), "invalid cache content", cache.NoExpiration)
			service := NewCatalogService(&http.Client{}, nil, c)

			item, err := service.GetCatalogItem(tt.catalogName, tt.packageName)
			if tt.wantError {
				require.ErrorContains(t, err, "is not valid")
			} else {
				require.NoError(t, err)
			}
			assert.Equal(t, tt.want, item)
		})
	}
}

func TestGetCatalogItemIncludesChannelsAndVersions(t *testing.T) {
	client := &mockCatalogdClient{
		packages: []declcfg.Package{{Name: "test-package"}, {Name: "other-package"}},
		metas: []json.RawMessage{
			json.RawMessage(`{"schema":"olm.channel","name":"stable","package":"test-package","entries":[{"name":"test-bundle.v1.0.0"},{"name":"duplicate-version"},{"name":"test-bundle.v0.5.0"},{"name":"test-bundle.v2.0.0"},{"name":"missing-bundle"},{"name":"invalid-bundle"}]}`),
			json.RawMessage(`{"schema":"olm.channel","name":"fast","package":"test-package","entries":[{"name":"test-bundle.v2.0.0"}]}`),
			json.RawMessage(`{"schema":"olm.channel","name":"empty","package":"test-package","entries":[]}`),
			json.RawMessage(`{"schema":"olm.channel","name":"other","package":"other-package","entries":[{"name":"test-bundle.v1.0.0"}]}`),
		},
		bundles: []declcfg.Bundle{
			{
				Name:       "test-bundle.v0.5.0",
				Package:    "test-package",
				Properties: []property.Property{property.MustBuildPackage("test-package", "0.5.0")},
			},
			{
				Name:       "test-bundle.v1.0.0-rc.1",
				Package:    "test-package",
				Properties: []property.Property{property.MustBuildPackage("test-package", "1.0.0-rc.1")},
			},
			{
				Name:       "duplicate-version",
				Package:    "test-package",
				Properties: []property.Property{property.MustBuildPackage("test-package", "1.0.0")},
			},
			{
				Name:       "invalid-bundle",
				Package:    "test-package",
				Properties: []property.Property{property.MustBuildPackage("test-package", "invalid")},
			},
			{
				Name:    "test-bundle.v1.0.0",
				Package: "other-package",
				Properties: []property.Property{
					property.MustBuildPackage("other-package", "3.0.0"),
					{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata(`"displayName":"other"`)},
				},
			},
			{
				Name:    "test-bundle.v1.0.0",
				Package: "test-package",
				Properties: []property.Property{
					property.MustBuildPackage("test-package", "1.0.0"),
					{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata(`"displayName":"v1"`)},
				},
			},
			{
				Name:    "test-bundle.v2.0.0",
				Package: "test-package",
				Properties: []property.Property{
					property.MustBuildPackage("test-package", "2.0.0"),
					{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata(`"displayName":"v2"`)},
				},
			},
		},
	}
	service := NewCatalogService(&http.Client{}, nil, cache.New(cache.NoExpiration, 0))
	service.client = client
	require.NoError(t, service.UpdateCatalog("test-catalog", ""))

	item, err := service.GetCatalogItem("test-catalog", "test-package")
	require.NoError(t, err)
	require.NotNil(t, item)
	assert.Equal(t, "2.0.0", item.Version)
	assert.Equal(t, []string{"2.0.0", "1.0.0", "1.0.0-rc.1", "0.5.0"}, item.Versions)
	assert.Equal(t, []ConsoleCatalogChannel{
		{Name: "empty", Versions: []string{}},
		{Name: "fast", Versions: []string{"2.0.0"}},
		{Name: "stable", Versions: []string{"2.0.0", "1.0.0", "0.5.0"}},
	}, item.Channels)

	// The collection serves the same package item as the single-item endpoint.
	items, err := service.GetCatalogItems()
	require.NoError(t, err)
	require.Len(t, items, 2)
	assert.Equal(t, *item, items[0])
	otherItem, err := service.GetCatalogItem("test-catalog", "other-package")
	require.NoError(t, err)
	require.NotNil(t, otherItem)
	assert.Equal(t, []string{"3.0.0"}, otherItem.Versions)
	assert.Equal(t, []ConsoleCatalogChannel{{Name: "other", Versions: []string{"3.0.0"}}}, otherItem.Channels)

	// Refresh replaces channel membership and removes versions no longer present.
	client.metas = nil
	client.bundles = client.bundles[len(client.bundles)-1:]
	require.NoError(t, service.UpdateCatalog("test-catalog", ""))
	updatedItem, err := service.GetCatalogItem("test-catalog", "test-package")
	require.NoError(t, err)
	require.NotNil(t, updatedItem)
	assert.Equal(t, []string{"2.0.0"}, updatedItem.Versions)
	assert.Equal(t, []ConsoleCatalogChannel{}, updatedItem.Channels)
}

func TestGetCatalogItemsInvalidCache(t *testing.T) {
	items := []ConsoleCatalogItem{{Name: "valid-package", Catalog: "valid-catalog"}}
	tests := []struct {
		name      string
		entry     cache.Item
		wantError string
	}{
		{name: "missing catalog", wantError: "cache miss"},
		{name: "malformed catalog", entry: cache.Item{Object: "invalid"}, wantError: "is not valid"},
		{
			name:      "expired catalog",
			entry:     cache.Item{Object: newCachedCatalog(items), Expiration: time.Now().Add(-time.Hour).UnixNano()},
			wantError: "cache miss",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			entries := map[string]cache.Item{
				getCatalogItemsKey("valid-catalog"): {Object: newCachedCatalog(items)},
			}
			if tt.entry.Object != nil {
				entries[getCatalogItemsKey("invalid-catalog")] = tt.entry
			}
			c := cache.NewFrom(cache.NoExpiration, 0, entries)
			c.Set(getCatalogBaseURLKey("invalid-catalog"), "http://catalogd.test", cache.NoExpiration)
			c.Set(getCatalogLastModifiedKey("invalid-catalog"), "Thu, 01 Jan 2026 00:00:00 GMT", cache.NoExpiration)
			service := NewCatalogService(&http.Client{}, nil, c)
			service.index = map[string]struct{}{"invalid-catalog": {}, "valid-catalog": {}}

			returnedItems, err := service.GetCatalogItems()
			require.ErrorContains(t, err, tt.wantError)
			assert.Nil(t, returnedItems)
			assert.NotContains(t, service.index, "invalid-catalog")
			for _, key := range []string{getCatalogItemsKey("invalid-catalog"), getCatalogBaseURLKey("invalid-catalog"), getCatalogLastModifiedKey("invalid-catalog")} {
				value, found := c.Get(key)
				assert.False(t, found, "invalid catalog entry %q should be removed", key)
				assert.Nil(t, value)
			}
			returnedItems, err = service.GetCatalogItems()
			require.NoError(t, err)
			assert.Equal(t, items, returnedItems)
		})
	}
}

func TestProcessCatalogInvalidData(t *testing.T) {
	tests := []struct {
		name string
		data string
	}{
		{name: "malformed JSON", data: `{"schema":`},
		{name: "invalid package", data: `{"schema":"olm.package","name":"test","defaultChannel":42}`},
		{name: "invalid channel", data: `{"schema":"olm.channel","name":"stable","package":"test","entries":42}`},
		{name: "invalid bundle", data: `{"schema":"olm.bundle","name":"test.v1.0.0","package":"test","image":42}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			service := &CatalogService{}
			resp := &http.Response{Body: io.NopCloser(strings.NewReader(tt.data))}
			t.Cleanup(func() { resp.Body.Close() })
			catalogData, err := service.processCatalog(resp)
			require.Error(t, err)
			assert.Nil(t, catalogData)
		})
	}
}

func TestUpdateCatalogRebuildsPackageIndex(t *testing.T) {
	client := &mockCatalogdClient{}
	setPackages := func(version string, names ...string) {
		client.packages = nil
		client.bundles = nil
		for _, name := range names {
			client.packages = append(client.packages, declcfg.Package{Name: name})
			client.bundles = append(client.bundles, declcfg.Bundle{
				Name:    name + ".v" + version,
				Package: name,
				Properties: []property.Property{
					property.MustBuildPackage(name, version),
					{Type: property.TypeCSVMetadata, Value: compatibleCSVMetadata("")},
				},
			})
		}
	}
	service := NewCatalogService(&http.Client{}, nil, cache.New(5*time.Minute, 10*time.Minute))
	service.client = client

	setPackages("1.0.0", "retained-package", "removed-package")
	require.NoError(t, service.UpdateCatalog("test-catalog", ""))
	originalItem, err := service.GetCatalogItem("test-catalog", "retained-package")
	require.NoError(t, err)
	require.NotNil(t, originalItem)
	assert.Equal(t, "1.0.0", originalItem.Version)

	// Move the retained package to a different position and replace another package.
	setPackages("2.0.0", "added-package", "retained-package")
	require.NoError(t, service.UpdateCatalog("test-catalog", ""))
	items, err := service.GetCatalogItems()
	require.NoError(t, err)
	require.Len(t, items, 2)
	assert.Equal(t, "added-package", items[0].Name)
	assert.Equal(t, "retained-package", items[1].Name)
	for i := range items {
		item, err := service.GetCatalogItem("test-catalog", items[i].Name)
		require.NoError(t, err)
		require.NotNil(t, item)
		assert.Equal(t, items[i], *item)
		assert.Equal(t, "2.0.0", item.Version)
	}
	item, err := service.GetCatalogItem("test-catalog", "removed-package")
	require.NoError(t, err)
	assert.Nil(t, item)
	assert.Equal(t, "1.0.0", originalItem.Version)

	service.RemoveCatalog("test-catalog")
	item, err = service.GetCatalogItem("test-catalog", "retained-package")
	require.NoError(t, err)
	assert.Nil(t, item)
	items, err = service.GetCatalogItems()
	require.NoError(t, err)
	assert.Empty(t, items)
}

func TestGetPackageIcon(t *testing.T) {
	t.Run("should return icon from cache", func(t *testing.T) {
		c := cache.New(5*time.Minute, 10*time.Minute)
		cachedIcon := &CachedIcon{
			Data:         []byte("cached-icon-data"),
			MediaType:    "image/svg+xml",
			LastModified: time.Now().UTC().Format(http.TimeFormat),
			ETag:         "cached-etag",
		}
		c.Set(getCatalogIconKey("test-catalog", "test-package"), cachedIcon, cache.NoExpiration)

		service := &CatalogService{
			cache: c,
			index: make(map[string]struct{}),
		}

		icon, err := service.GetPackageIcon("test-catalog", "test-package")

		require.NoError(t, err)
		assert.Equal(t, cachedIcon, icon)
	})

	t.Run("should fetch icon from catalogd on cache miss", func(t *testing.T) {
		c := cache.New(5*time.Minute, 10*time.Minute)
		// Set the base URL so the service knows where to fetch from
		c.Set(getCatalogBaseURLKey("test-catalog"), "http://catalogd.test", cache.NoExpiration)

		iconData := []byte("test-icon-data")
		client := &mockCatalogdClient{
			packageIconMap: map[string]*declcfg.Package{
				"test-package": {
					Name: "test-package",
					Icon: &declcfg.Icon{
						Data:      iconData,
						MediaType: "image/png",
					},
				},
			},
		}

		service := &CatalogService{
			cache:  c,
			client: client,
			index:  make(map[string]struct{}),
		}

		icon, err := service.GetPackageIcon("test-catalog", "test-package")

		require.NoError(t, err)
		require.NotNil(t, icon)
		assert.Equal(t, iconData, icon.Data)
		assert.Equal(t, "image/png", icon.MediaType)
		assert.NotEmpty(t, icon.ETag)
		assert.NotEmpty(t, icon.LastModified)

		// Verify the icon was cached
		cachedIcon, found := c.Get(getCatalogIconKey("test-catalog", "test-package"))
		assert.True(t, found)
		assert.Equal(t, icon, cachedIcon)
	})

	t.Run("should return nil when package not found", func(t *testing.T) {
		c := cache.New(5*time.Minute, 10*time.Minute)
		c.Set(getCatalogBaseURLKey("test-catalog"), "http://catalogd.test", cache.NoExpiration)

		client := &mockCatalogdClient{
			packageIconMap:   map[string]*declcfg.Package{},
			fetchPackageCode: http.StatusNotFound,
		}

		service := &CatalogService{
			cache:  c,
			client: client,
			index:  make(map[string]struct{}),
		}

		icon, err := service.GetPackageIcon("test-catalog", "nonexistent-package")

		require.NoError(t, err)
		assert.Nil(t, icon)
	})

	t.Run("should return nil when package has no icon", func(t *testing.T) {
		c := cache.New(5*time.Minute, 10*time.Minute)
		c.Set(getCatalogBaseURLKey("test-catalog"), "http://catalogd.test", cache.NoExpiration)

		client := &mockCatalogdClient{
			packageIconMap: map[string]*declcfg.Package{
				"test-package": {
					Name: "test-package",
					Icon: nil, // No icon
				},
			},
		}

		service := &CatalogService{
			cache:  c,
			client: client,
			index:  make(map[string]struct{}),
		}

		icon, err := service.GetPackageIcon("test-catalog", "test-package")

		require.NoError(t, err)
		assert.Nil(t, icon)
	})

	t.Run("should return error when fetch fails", func(t *testing.T) {
		c := cache.New(5*time.Minute, 10*time.Minute)
		c.Set(getCatalogBaseURLKey("test-catalog"), "http://catalogd.test", cache.NoExpiration)

		client := &mockCatalogdClient{
			fetchPackageErr: fmt.Errorf("network error"),
		}

		service := &CatalogService{
			cache:  c,
			client: client,
			index:  make(map[string]struct{}),
		}

		icon, err := service.GetPackageIcon("test-catalog", "test-package")

		require.Error(t, err)
		assert.Nil(t, icon)
		assert.Contains(t, err.Error(), "network error")
	})
}
