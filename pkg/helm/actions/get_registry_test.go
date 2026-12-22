package actions

import (
	"errors"
	"io"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"
	"helm.sh/helm/v3/pkg/action"
	"helm.sh/helm/v3/pkg/chartutil"
	kubefake "helm.sh/helm/v3/pkg/kube/fake"
	"helm.sh/helm/v3/pkg/registry"
	"helm.sh/helm/v3/pkg/storage"
	"helm.sh/helm/v3/pkg/storage/driver"

	"github.com/openshift/console/pkg/helm/utils"
)

func TestGetDefaultOCIRegistry_Success(t *testing.T) {
	store := storage.Init(driver.NewMemory())
	conf := &action.Configuration{
		RESTClientGetter: FakeConfig{},
		Releases:         store,
		KubeClient:       &kubefake.PrintingKubeClient{Out: io.Discard},
		Capabilities:     chartutil.DefaultCapabilities,
	}
	require.Nil(t, conf.RegistryClient, "Registry Client should be nil")

	// Store original values
	originalReleases := conf.Releases
	originalKubeClient := conf.KubeClient
	originalCapabilities := conf.Capabilities

	err := GetDefaultOCIRegistry(conf)
	require.NoError(t, err)
	require.NotNil(t, conf.RegistryClient, "Registry Client should not be nil")

	// Verify other configuration fields are not modified.
	require.Equal(t, originalReleases, conf.Releases, "Releases should not be modified")
	require.Equal(t, originalKubeClient, conf.KubeClient, "KubeClient should not be modified")
	require.Equal(t, originalCapabilities, conf.Capabilities, "Capabilities should not be modified")

}

func TestGetOCIRegistry_NilConfig(t *testing.T) {
	err := GetOCIRegistry(nil, false, false)
	require.Error(t, err)
	require.Contains(t, err.Error(), "action configuration cannot be nil")
}

func TestGetOCIRegistry_Success(t *testing.T) {
	tests := []struct {
		name          string
		skipTLSVerify bool
		plainHTTP     bool
	}{
		{
			name:          "default options",
			skipTLSVerify: false,
			plainHTTP:     false,
		},
		{
			name:          "with skipTLSVerify",
			skipTLSVerify: true,
			plainHTTP:     false,
		},
		{
			name:          "with plainHTTP",
			skipTLSVerify: false,
			plainHTTP:     true,
		},
		{
			name:          "with both skipTLSVerify and plainHTTP",
			skipTLSVerify: true,
			plainHTTP:     true,
		},
	}
	originalNewRegistryClient := newRegistryClient
	defer func() {
		newRegistryClient = originalNewRegistryClient
	}()

	for _, tt := range tests {
		newRegistryClient = func(options ...registry.ClientOption) (*registry.Client, error) {
			// Debug is the baseline option. The pinned HTTP client is always
			// present; TLS verification is configured on that client.
			expectedExtra := 1
			if tt.plainHTTP {
				expectedExtra++
			}
			require.Equal(t, expectedExtra, len(options)-1, "Expected %d extra options, got %d", expectedExtra, len(options)-1)
			return &registry.Client{}, nil
		}
		t.Run(tt.name, func(t *testing.T) {
			store := storage.Init(driver.NewMemory())
			conf := &action.Configuration{
				RESTClientGetter: FakeConfig{},
				Releases:         store,
				KubeClient:       &kubefake.PrintingKubeClient{Out: io.Discard},
				Capabilities:     chartutil.DefaultCapabilities,
			}
			require.Nil(t, conf.RegistryClient, "Registry Client should be nil initially")

			err := GetOCIRegistry(conf, tt.skipTLSVerify, tt.plainHTTP)
			require.NoError(t, err)
			require.NotNil(t, conf.RegistryClient, "Registry Client should not be nil after GetOCIRegistry")
		})
	}
}

func TestGetOCIRegistry_NewClientError(t *testing.T) {
	// Save original function and restore after test
	originalNewRegistryClient := newRegistryClient
	defer func() { newRegistryClient = originalNewRegistryClient }()

	// Mock newRegistryClient to return an error
	newRegistryClient = func(options ...registry.ClientOption) (*registry.Client, error) {
		return nil, errors.New("mock registry client error")
	}

	store := storage.Init(driver.NewMemory())
	conf := &action.Configuration{
		RESTClientGetter: FakeConfig{},
		Releases:         store,
		KubeClient:       &kubefake.PrintingKubeClient{Out: io.Discard},
		Capabilities:     chartutil.DefaultCapabilities,
	}

	err := GetOCIRegistry(conf, false, false)
	require.Error(t, err)
	require.Contains(t, err.Error(), "failed to create registry client")
	require.Contains(t, err.Error(), "mock registry client error")
}

func TestOCITransportRejectsDisallowedDestination(t *testing.T) {
	prev := utils.LoopbackDialAllowed()
	utils.SetAllowLoopbackDialForTest(false)
	t.Cleanup(func() { utils.SetAllowLoopbackDialForTest(prev) })

	require.EqualError(t, validateOCIRegistryRequest(nil), "nil registry URL")

	proxy := ociTransport(false).Proxy
	allowed, err := http.NewRequest(http.MethodGet, "https://10.1.2.3/v2/", nil)
	require.NoError(t, err)
	_, err = proxy(allowed)
	require.NoError(t, err)

	loop, err := http.NewRequest(http.MethodGet, "https://127.0.0.1/v2/", nil)
	require.NoError(t, err)
	_, err = proxy(loop)
	require.ErrorIs(t, err, utils.ErrDisallowedHost)

	metadata, err := http.NewRequest(http.MethodGet, "https://169.254.169.254/latest/meta-data/", nil)
	require.NoError(t, err)
	_, err = proxy(metadata)
	require.ErrorIs(t, err, utils.ErrDisallowedHost)

	kube, err := http.NewRequest(http.MethodGet, "https://kubernetes.default.svc/api", nil)
	require.NoError(t, err)
	_, err = proxy(kube)
	require.ErrorIs(t, err, utils.ErrDisallowedHost)

	redirected, err := http.NewRequest(http.MethodGet, "https://127.0.0.1/v2/", nil)
	require.NoError(t, err)
	redirected.Response = &http.Response{Request: allowed}
	_, err = proxy(redirected)
	require.ErrorIs(t, err, utils.ErrDisallowedHost)
}
