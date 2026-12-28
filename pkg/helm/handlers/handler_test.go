package handlers

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"helm.sh/helm/v4/pkg/action"
	chart "helm.sh/helm/v4/pkg/chart/v2"
	release "helm.sh/helm/v4/pkg/release"
	releasecommon "helm.sh/helm/v4/pkg/release/common"
	releasev1 "helm.sh/helm/v4/pkg/release/v1"
	repo "helm.sh/helm/v4/pkg/repo/v1"
	"helm.sh/helm/v4/pkg/storage/driver"
	kv1 "k8s.io/api/core/v1"
	v1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/dynamic/fake"
	corev1 "k8s.io/client-go/kubernetes/typed/core/v1"
	corev1client "k8s.io/client-go/kubernetes/typed/core/v1"
	"k8s.io/client-go/rest"
	"sigs.k8s.io/yaml"

	"github.com/openshift/console/pkg/auth"
	"github.com/openshift/console/pkg/helm/actions"
	"github.com/openshift/console/pkg/helm/chartproxy"
)

var fakeReleaseList = []*releasev1.Release{
	{
		Name: "Test",
	},
}

var fakeReleaseHistory = []*releasev1.Release{
	{
		Name:    "test",
		Version: 1,
	},
	{
		Name:    "test",
		Version: 2,
	},
}
var fakeSecret = kv1.Secret{
	TypeMeta: v1.TypeMeta{},
	ObjectMeta: v1.ObjectMeta{
		Name: "Test",
	},
}
var fakeRelease = releasev1.Release{
	Name: "Test",
}

var fakeUninstallResponse = &release.UninstallReleaseResponse{
	Release: &fakeRelease,
	Info:    "",
}

var fakeReleaseManifest = "manifest-data"

func fakeHelmHandler() helmHandlers {
	return helmHandlers{
		getActionConfigurations: getFakeActionConfigurations,
	}
}

func fakeInstallChart(mockedRelease *releasev1.Release, err error) func(ns string, name string, url string, values map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanup bool, indexEntry string) (*releasev1.Release, error) {
	return func(ns string, name string, url string, values map[string]interface{}, conf *action.Configuration, cliet dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanup bool, indexEntry string) (r *releasev1.Release, er error) {
		return mockedRelease, err
	}
}

func fakeInstallChartAsync(mockedSecret *kv1.Secret, err error) func(ns string, name string, url string, values map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanup bool, indexEntry string) (*kv1.Secret, error) {
	return func(ns string, name string, url string, values map[string]interface{}, conf *action.Configuration, cliet dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanup bool, indexEntry string) (r *kv1.Secret, er error) {
		return mockedSecret, err
	}
}

func fakeListReleases(mockedReleases []*releasev1.Release, err error) func(conf *action.Configuration, isTopology bool) ([]*releasev1.Release, error) {
	return func(conf *action.Configuration, isTopology bool) (releases []*releasev1.Release, er error) {
		return mockedReleases, err
	}
}

func fakeGetManifest(mockedManifest string, err error) func(name string, url string, values map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, ns string, indexEntry string, fileCleanup bool) (string, error) {
	return func(name string, url string, values map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, ns string, indexEntry string, fileCleanup bool) (r string, er error) {
		return mockedManifest, err
	}
}

func fakeGetRelease(name string, t *testing.T, mockedRelease *releasev1.Release, err error) func(releaseName string, conf *action.Configuration) (*releasev1.Release, error) {
	return func(releaseName string, conf *action.Configuration) (r *releasev1.Release, er error) {
		if name != releaseName {
			t.Errorf("release name mismatch expected is %s, received %s", name, releaseName)
		}
		return mockedRelease, err
	}
}

func mockedHelmGetChart(c *chart.Chart, e error) func(url string, conf *action.Configuration, namespace string, client dynamic.Interface, coreClient corev1client.CoreV1Interface, filesCleanup bool, indexEntry string) (*chart.Chart, error) {
	return func(url string, conf *action.Configuration, namespace string, client dynamic.Interface, coreClient corev1client.CoreV1Interface, filesCleanup bool, indexEntry string) (*chart.Chart, error) {
		return c, e
	}
}

func fakeGetReleaseHistory(name string, fakeHistory []*releasev1.Release, t *testing.T, err error) func(name string, conf *action.Configuration) ([]*releasev1.Release, error) {
	return func(n string, conf *action.Configuration) ([]*releasev1.Release, error) {
		if name != n {
			t.Errorf("release name mismatch expected is %s, received %s", n, name)
		}
		return fakeHistory, err
	}
}

func fakeUninstallRelease(name string, t *testing.T, fakeResp *release.UninstallReleaseResponse, err error) func(name string, conf *action.Configuration) (*release.UninstallReleaseResponse, error) {
	return func(n string, conf *action.Configuration) (*release.UninstallReleaseResponse, error) {
		if n != name {
			t.Errorf("release name mismatch expected is %s, received %s", n, name)
		}
		return fakeResp, err
	}
}

func fakeUpgradeRelease(name, ns string, t *testing.T, fakeRelease *releasev1.Release, err error) func(ns, name, url string, vals map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanUp bool, indexEntry string) (*releasev1.Release, error) {
	return func(namespace, n, url string, vals map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanUp bool, indexEntry string) (*releasev1.Release, error) {
		if namespace != ns {
			t.Errorf("Namespace mismatch expected %s received %s", ns, namespace)
		}
		if name != n {
			t.Errorf("Name mismatch expected %s received %s", name, n)
		}
		return fakeRelease, err
	}
}

func fakeUpgradeReleaseAsync(name, ns string, t *testing.T, fakeSecret *kv1.Secret, err error) func(ns, name, url string, vals map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanUp bool, indexEntry string, basicAuthSecretName string) (*kv1.Secret, error) {
	return func(namespace, n, url string, vals map[string]interface{}, conf *action.Configuration, client dynamic.Interface, coreClient corev1client.CoreV1Interface, fileCleanUp bool, indexEntry string, basicAuthSecretName string) (*kv1.Secret, error) {
		if namespace != ns {
			t.Errorf("Namespace mismatch expected %s received %s", ns, namespace)
		}
		if name != n {
			t.Errorf("Name mismatch expected %s received %s", name, n)
		}
		return fakeSecret, err
	}
}

func fakeRollbackRelease(name string, t *testing.T, rel *releasev1.Release, err error) func(name string, revision int, conf *action.Configuration) (*releasev1.Release, error) {
	return func(n string, revision int, conf *action.Configuration) (*releasev1.Release, error) {
		if name != n {
			t.Errorf("Release name mismatch expected is %s and received %s", name, n)
		}
		return rel, err
	}
}

func fakeHelmGetChartRepos(indexFile *repo.IndexFile, err error) func(c dynamic.Interface, coreClient corev1.CoreV1Interface, caCert []byte) (*repo.IndexFile, error) {
	return func(c dynamic.Interface, coreClient corev1.CoreV1Interface, caCerts []byte) (*repo.IndexFile, error) {
		return indexFile, err
	}
}

func fakeDynamicClient(err error) func(conf *rest.Config) (dynamic.Interface, error) {
	return func(conf *rest.Config) (dynamic.Interface, error) {
		return fake.NewSimpleDynamicClient(runtime.NewScheme()), err
	}
}

type fakeProxy struct {
	repo *repo.IndexFile
	chartproxy.Proxy
	error
	onlyCompatible bool
	testContext    *testing.T
	namespace      string
}

func (p fakeProxy) IndexFile(onlyCompatible bool, namespace string, indexSchemes []string, repoName string) (*repo.IndexFile, error) {
	if onlyCompatible != p.onlyCompatible {
		p.testContext.Errorf("Expected compatible flag is %t received %t", p.onlyCompatible, onlyCompatible)
	}
	if namespace != p.namespace {
		p.testContext.Errorf("Expected namespace is %s received %s", p.namespace, namespace)
	}
	return p.repo, p.error
}

type FakeConfig struct {
	action.RESTClientGetter
}

func (f FakeConfig) ToRESTConfig() (config *rest.Config, err error) {
	return &rest.Config{}, nil
}

func getFakeActionConfigurations(string, string, string, *http.RoundTripper) *action.Configuration {
	return &action.Configuration{
		RESTClientGetter: FakeConfig{},
	}
}

func fakeInstallChartFromURL(mockedSecret *kv1.Secret, err error) func(ns string, name string, url string, values map[string]interface{}, conf *action.Configuration, coreClient corev1client.CoreV1Interface, version string, basicAuthSecretName string) (*kv1.Secret, error) {
	return func(ns string, name string, url string, values map[string]interface{}, conf *action.Configuration, coreClient corev1client.CoreV1Interface, version string, basicAuthSecretName string) (*kv1.Secret, error) {
		return mockedSecret, err
	}
}

func TestHelmHandlers_HandleHelmList(t *testing.T) {
	tests := []struct {
		name             string
		expectedResponse string
		releaseList      []*releasev1.Release
		error
		httpStatusCode int
	}{
		{
			name:             "Error occurred at listing releases",
			error:            errors.New("unknown error occurred"),
			httpStatusCode:   http.StatusBadGateway,
			expectedResponse: `{"error":"Failed to list helm releases: unknown error occurred"}`,
		},
		{
			name:             "Return releases serialized in JSON format",
			expectedResponse: `[{"name":"Test"}]`,
			releaseList:      fakeReleaseList,
			httpStatusCode:   http.StatusOK,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.listReleases = fakeListReleases(tt.releaseList, tt.error)

			request := httptest.NewRequest("", "/foo", strings.NewReader("{}"))
			response := httptest.NewRecorder()

			handlers.HandleHelmList(&auth.User{}, response, request)
			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != "application/json" {
				t.Errorf("content type should be application/json but got %s", response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}

		})
	}
}

func TestHelmHandlers_HandleHelmInstall(t *testing.T) {
	tests := []struct {
		name             string
		expectedResponse string
		installedRelease releasev1.Release
		error
		httpStatusCode int
	}{
		{
			name:             "Error occurred",
			expectedResponse: `{"error":"Failed to install helm chart: Chart path is invalid"}`,
			error:            errors.New("Chart path is invalid"),
			httpStatusCode:   http.StatusBadGateway,
		},
		{
			name:             "Successful install returns release info in JSON format",
			installedRelease: fakeRelease,
			httpStatusCode:   http.StatusOK,
			expectedResponse: `{"name":"Test"}`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.installChart = fakeInstallChart(&tt.installedRelease, tt.error)

			request := httptest.NewRequest("", "/foo", strings.NewReader("{}"))
			response := httptest.NewRecorder()

			handlers.HandleHelmInstall(&auth.User{}, response, request)
			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != "application/json" {
				t.Errorf("content type should be application/json but got %s", response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleHelmRenderManifest(t *testing.T) {
	tests := []struct {
		name                string
		expectedResponse    string
		expectedManifest    string
		expectedContentType string
		error
		httpStatusCode int
	}{
		{
			name:                "Error occurred",
			error:               errors.New("Chart path is invalid"),
			expectedResponse:    `{"error":"Failed to render manifests: Chart path is invalid"}`,
			httpStatusCode:      http.StatusBadGateway,
			expectedContentType: "application/json",
		},
		{
			name:                "Return manifest in yaml format",
			expectedResponse:    fakeReleaseManifest,
			expectedManifest:    fakeReleaseManifest,
			httpStatusCode:      http.StatusOK,
			expectedContentType: "text/yaml",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.renderManifests = fakeGetManifest(tt.expectedManifest, tt.error)

			request := httptest.NewRequest("", "/foo", strings.NewReader("{}"))
			response := httptest.NewRecorder()

			handlers.HandleHelmRenderManifests(&auth.User{}, response, request)

			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != tt.expectedContentType {
				t.Errorf("content type should be %s but got %s", tt.expectedContentType, response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}

		})
	}
}

func TestHelmHandlers_HandleGetRelease(t *testing.T) {
	tests := []struct {
		name             string
		expectedResponse string
		release          *releasev1.Release
		releaseName      string
		error
		httpStatusCode int
	}{
		{
			name:             "Error occurred at finding release",
			error:            errors.New("unknown error occurred"),
			httpStatusCode:   http.StatusBadGateway,
			releaseName:      "Test",
			expectedResponse: `{"error":"Failed to get helm release: unknown error occurred"}`,
		},
		{
			name:             "Return the requested release serialized in JSON format",
			expectedResponse: `{"name":"Test"}`,
			release:          &fakeRelease,
			releaseName:      "Test",
			httpStatusCode:   http.StatusOK,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.getRelease = fakeGetRelease(tt.releaseName, t, tt.release, tt.error)

			request := httptest.NewRequest("", "/foo?name="+tt.releaseName, strings.NewReader("{}"))
			response := httptest.NewRecorder()

			handlers.HandleGetRelease(&auth.User{}, response, request)

			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}

		})
	}
}

func TestHelmHandlers_HandleGetChart(t *testing.T) {
	tests := []struct {
		name                string
		expectedResponse    string
		expectedChart       chart.Chart
		expectedContentType string
		error
		httpStatusCode int
	}{
		{
			name:                "Error occurred",
			error:               errors.New("Chart path is invalid"),
			expectedResponse:    `{"error":"Failed to retrieve chart: Chart path is invalid"}`,
			httpStatusCode:      http.StatusBadRequest,
			expectedContentType: "application/json",
		},
		{
			name:             "Return chart info in json format",
			expectedResponse: `{"metadata":{"name":"foo"},"lock":null,"templates":null,"values":null,"schema":null,"schemamodtime":"0001-01-01T00:00:00Z","files":null}`,
			expectedChart: chart.Chart{
				Metadata: &chart.Metadata{
					Name: "foo",
				},
			},
			httpStatusCode:      http.StatusOK,
			expectedContentType: "application/json",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.getChart = mockedHelmGetChart(&tt.expectedChart, tt.error)

			request := httptest.NewRequest("", "/foo", strings.NewReader("{}"))
			response := httptest.NewRecorder()

			handlers.HandleChartGet(&auth.User{}, response, request)

			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != tt.expectedContentType {
				t.Errorf("content type should be %s but got %s", tt.expectedContentType, response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleGetReleaseHistory(t *testing.T) {
	tests := []struct {
		name                string
		expectedResponse    string
		history             []*releasev1.Release
		expectedContentType string
		error
		httpStatusCode int
		releaseName    string
	}{
		{
			name:                "chart release history should error out when there is error from helm",
			error:               errors.New("Chart path is invalid"),
			expectedResponse:    `{"error":"Failed to list helm release history: Chart path is invalid"}`,
			httpStatusCode:      http.StatusBadRequest,
			expectedContentType: "application/json",
			releaseName:         "test",
		},
		{
			name:                "Get successful release history",
			expectedResponse:    `[{"name":"test","version":1},{"name":"test","version":2}]`,
			history:             fakeReleaseHistory,
			httpStatusCode:      http.StatusOK,
			expectedContentType: "application/json",
			releaseName:         "test",
		},
		{
			name:                "NotFound error should be returned if release does not exist",
			error:               actions.ErrReleaseNotFound,
			expectedResponse:    `{"error":"Failed to list helm release history: release: not found"}`,
			httpStatusCode:      http.StatusNotFound,
			expectedContentType: "application/json",
			releaseName:         "test",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.getReleaseHistory = fakeGetReleaseHistory(tt.releaseName, tt.history, t, tt.error)

			request := httptest.NewRequest("", "/foo?name="+tt.releaseName, strings.NewReader(`{}`))
			response := httptest.NewRecorder()

			handlers.HandleGetReleaseHistory(&auth.User{}, response, request)

			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != tt.expectedContentType {
				t.Errorf("content type should be %s but got %s", tt.expectedContentType, response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleHelmUninstallRelease(t *testing.T) {
	tests := []struct {
		name                string
		expectedResponse    string
		uninstallResponse   *release.UninstallReleaseResponse
		expectedContentType string
		releaseName         string
		releaseNamespace    string
		error
		httpStatusCode int
	}{
		{
			name:                "Invalid chart uninstall release test",
			error:               errors.New("Chart path is invalid"),
			expectedResponse:    `{"error":"Failed to uninstall helm release: Chart path is invalid"}`,
			httpStatusCode:      http.StatusBadRequest,
			expectedContentType: "application/json",
			releaseName:         "test",
			releaseNamespace:    "test-namespace",
		},
		{
			name:                "Valid chart uninstall release test",
			expectedResponse:    `{"release":{"name":"Test"}}`,
			uninstallResponse:   fakeUninstallResponse,
			httpStatusCode:      http.StatusOK,
			expectedContentType: "application/json",
			releaseName:         "test",
			releaseNamespace:    "test-namespace",
		},
		{
			name:                "uninstalling non exist release should return not found",
			error:               actions.ErrReleaseNotFound,
			expectedResponse:    `{"error":"Failed to uninstall helm release: release: not found"}`,
			httpStatusCode:      http.StatusNotFound,
			expectedContentType: "application/json",
			releaseName:         "test",
			releaseNamespace:    "test-namespace",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.uninstallRelease = fakeUninstallRelease(tt.releaseName, t, tt.uninstallResponse, tt.error)

			request := httptest.NewRequest("", fmt.Sprintf("/foo?name=%s&ns=%s", tt.releaseName, tt.releaseNamespace), strings.NewReader("{}"))
			response := httptest.NewRecorder()

			handlers.HandleUninstallRelease(&auth.User{}, response, request)

			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != tt.expectedContentType {
				t.Errorf("content type should be %s but got %s", tt.expectedContentType, response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleHelmRollbackRelease(t *testing.T) {
	tests := []struct {
		name                string
		expectedResponse    string
		release             *releasev1.Release
		expectedContentType string
		body                string
		releaseName         string
		releaseNamespace    string
		error
		httpStatusCode int
	}{
		{
			name:                "Invalid chart rollback release test",
			error:               errors.New("Chart path is invalid"),
			body:                `{"name": "test", "namespace":"test", "version":1}`,
			expectedResponse:    `{"error":"Failed to rollback helm release: Chart path is invalid"}`,
			httpStatusCode:      http.StatusBadRequest,
			expectedContentType: "application/json",
			releaseName:         "test",
			releaseNamespace:    "test",
		},
		{
			name:             "Valid chart rollback release test",
			expectedResponse: `{"name":"test-release","info":{"status":"deployed"},"version":1}`,
			body:             `{"name": "test", "namespace":"test", "version":1}`,
			release: &releasev1.Release{
				Name: "test-release",
				Info: &releasev1.Info{
					Status: releasecommon.StatusDeployed,
				},
				Version: 1,
			},
			expectedContentType: "application/json",
			error:               nil,
			httpStatusCode:      http.StatusOK,
			releaseName:         "test",
			releaseNamespace:    "test",
		},
		{
			name:                "Invalid body in the request should throw an json parsing error",
			expectedResponse:    `{"error":"Failed to parse request: json: cannot unmarshal string into Go struct field HelmRequest.version of type int"}`,
			body:                `{"name": "test", "namespace":"test", "version":"abc"}`,
			expectedContentType: "application/json",
			error:               errors.New(`{"error":"Failed to parse request: json: cannot unmarshal string into Go struct field HelmRequest.version of type int"}`),
			httpStatusCode:      http.StatusBadRequest,
			releaseName:         "test",
			releaseNamespace:    "test",
		},
		{
			name:                "Non exist release rollback should return revision not found error",
			error:               actions.ErrReleaseRevisionNotFound,
			body:                `{"name": "test", "namespace":"test", "version":1}`,
			expectedResponse:    `{"error":"Failed to rollback helm release: revision not found for provided release"}`,
			httpStatusCode:      http.StatusNotFound,
			expectedContentType: "application/json",
			releaseName:         "test",
			releaseNamespace:    "test",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			var request *http.Request

			handlers.rollbackRelease = fakeRollbackRelease(tt.releaseName, t, tt.release, tt.error)

			request = httptest.NewRequest("", "/foo", strings.NewReader(tt.body))
			response := httptest.NewRecorder()

			handlers.HandleRollbackRelease(&auth.User{}, response, request)

			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != tt.expectedContentType {
				t.Errorf("content type should be %s but got %s", tt.expectedContentType, response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleHelmUpgradeRelease(t *testing.T) {
	tests := []struct {
		name                string
		expectedResponse    string
		expectedContentType string
		release             *releasev1.Release
		error
		httpStatusCode  int
		requestBody     string
		releaseName     string
		releaseNamepace string
	}{
		{
			name:                "Invalid chart path upgrade release test",
			error:               errors.New("Chart path is invalid"),
			expectedResponse:    `{"error":"Failed to upgrade helm release: Chart path is invalid"}`,
			httpStatusCode:      http.StatusBadRequest,
			expectedContentType: "application/json",
			requestBody:         `{"name":"test", "namespace": "test-namespace", "version": 1}`,
			releaseName:         "test",
			releaseNamepace:     "test-namespace",
		},
		{
			name:                "Valid chart upgrade release",
			expectedResponse:    `{"name":"Test"}`,
			release:             &fakeRelease,
			expectedContentType: "application/json",
			error:               nil,
			httpStatusCode:      http.StatusOK,
			requestBody:         `{"name":"test", "namespace": "test-namespace"}`,
			releaseName:         "test",
			releaseNamepace:     "test-namespace",
		},
		{
			name:                "Upgrade of non exist release should return no revision found error",
			expectedResponse:    `{"error":"Failed to upgrade helm release: revision not found for provided release"}`,
			release:             &fakeRelease,
			expectedContentType: "application/json",
			error:               actions.ErrReleaseRevisionNotFound,
			httpStatusCode:      http.StatusNotFound,
			requestBody:         `{"name":"test", "namespace": "test-namespace"}`,
			releaseName:         "test",
			releaseNamepace:     "test-namespace",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			var request *http.Request

			handlers.upgradeRelease = fakeUpgradeRelease(tt.releaseName, tt.releaseNamepace, t, tt.release, tt.error)

			request = httptest.NewRequest("", "/foo", strings.NewReader(tt.requestBody))

			response := httptest.NewRecorder()

			handlers.HandleUpgradeRelease(&auth.User{}, response, request)

			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != tt.expectedContentType {
				t.Errorf("content type should be %s but got %s", tt.expectedContentType, response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_Index(t *testing.T) {
	tests := []struct {
		name             string
		indexFile        *repo.IndexFile
		httpStatusCode   int
		proxyNewError    error
		indexFileError   error
		expectedResponse string
		urlQuery         string
		onlyCompatible   bool
		namespace        string
	}{
		{
			name: "valid repo index file should return correct response",
			indexFile: &repo.IndexFile{
				APIVersion: "v1",
				Entries: map[string]repo.ChartVersions{
					"redhat-chart": {
						{
							Metadata: &chart.Metadata{
								Name:       "redhat-chart",
								Version:    "v1.0.0",
								APIVersion: "v1",
							},
							URLs: []string{"https://redhat-chart.url.com"},
						},
					},
				},
			},
			onlyCompatible: true,
			httpStatusCode: http.StatusOK,
		},
		{
			name: "valid repo index file should contain only entries compatible with the given cluster",
			indexFile: &repo.IndexFile{
				APIVersion: "v1",
				Entries: map[string]repo.ChartVersions{
					"redhat-chart": {
						{
							Metadata: &chart.Metadata{
								Name:        "redhat-chart",
								Version:     "v1.0.0",
								APIVersion:  "v1",
								KubeVersion: ">v1.16.0",
							},
							URLs: []string{"https://redhat-chart.url.com"},
						},
					},
				},
			},
			httpStatusCode: http.StatusOK,
			urlQuery:       "?onlyCompatible=true",
			onlyCompatible: true,
		},
		{
			name: "valid repo index file should contain only all entries",
			indexFile: &repo.IndexFile{
				APIVersion: "v1",
				Entries: map[string]repo.ChartVersions{
					"redhat-chart": {
						{
							Metadata: &chart.Metadata{
								Name:        "redhat-chart",
								Version:     "v1.0.0",
								APIVersion:  "v1",
								KubeVersion: ">v1.16.0",
							},
							URLs: []string{"https://redhat-chart.url.com"},
						},
					},
				},
			},
			httpStatusCode: http.StatusOK,
			urlQuery:       "?onlyCompatible=false",
			onlyCompatible: false,
		},
		{
			name: "valid repo index file should contain only entries compatible with the given cluster",
			indexFile: &repo.IndexFile{
				APIVersion: "v1",
				Entries: map[string]repo.ChartVersions{
					"redhat-chart": {
						{
							Metadata: &chart.Metadata{
								Name:        "redhat-chart",
								Version:     "v1.0.0",
								APIVersion:  "v1",
								KubeVersion: ">v1.16.0",
							},
							URLs: []string{"https://redhat-chart.url.com"},
						},
					},
				},
			},
			httpStatusCode: http.StatusOK,
			urlQuery:       "?onlyCompatible=true",
			onlyCompatible: true,
		},
		{
			name: "valid repo index file should contain entries from both cluster and namespace helm repositories",
			indexFile: &repo.IndexFile{
				APIVersion: "v1",
				Entries: map[string]repo.ChartVersions{
					"redhat-chart": {
						{
							Metadata: &chart.Metadata{
								Name:        "redhat-chart",
								Version:     "v1.0.0",
								APIVersion:  "v1",
								KubeVersion: ">v1.16.0",
							},
							URLs: []string{"https://redhat-chart.url.com"},
						},
					},
				},
			},
			httpStatusCode: http.StatusOK,
			urlQuery:       "?namespace=test-namespace",
			onlyCompatible: true,
			namespace:      "test-namespace",
		},
		{
			name:             "error case should return correct http header",
			httpStatusCode:   http.StatusInternalServerError,
			proxyNewError:    errors.New("Fake error"),
			expectedResponse: `{"error":"Failed to get k8s config: Fake error"}`,
			onlyCompatible:   true,
		},
		{
			name:             "Report error while retrieving the merged index",
			httpStatusCode:   http.StatusInternalServerError,
			indexFileError:   errors.New("Fake error"),
			expectedResponse: `{"error":"Failed to get index file: Fake error"}`,
			onlyCompatible:   true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var request *http.Request

			request = httptest.NewRequest(http.MethodGet, "/api/helm/charts/index.yaml"+tt.urlQuery, strings.NewReader(""))
			response := httptest.NewRecorder()

			user := &auth.User{
				Token: "foo",
			}
			handler := helmHandlers{
				newProxy: func(token string) (proxy chartproxy.Proxy, err error) {
					if token != user.Token {
						t.Errorf("Expected token %s but got %s", user.Token, token)
					}
					return &fakeProxy{
						repo:           tt.indexFile,
						error:          tt.indexFileError,
						testContext:    t,
						onlyCompatible: tt.onlyCompatible,
						namespace:      tt.namespace,
					}, tt.proxyNewError
				},
			}

			handler.HandleIndexFile(user, response, request)

			if tt.expectedResponse == "" && tt.indexFile != nil {
				expectedResponse, err := yaml.Marshal(tt.indexFile)
				tt.expectedResponse = string(expectedResponse)
				if err != nil {
					t.Error(err)
				}
			}

			if tt.expectedResponse != response.Body.String() {
				t.Errorf("Expected response isn't matching expected \n %s received \n %s", tt.expectedResponse, response.Body.String())
			}

			if response.Code != tt.httpStatusCode {
				t.Errorf("Response status code isn't matching expected %d received %d", tt.httpStatusCode, response.Code)
			}

			if tt.expectedResponse != "" && tt.expectedResponse != response.Body.String() {
				t.Errorf("Response not matching expected is %s and received %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleHelmInstallAsync(t *testing.T) {
	tests := []struct {
		name             string
		expectedResponse string
		installedSecret  kv1.Secret
		error
		httpStatusCode int
	}{
		{
			name:             "Error occurred",
			expectedResponse: `{"error":"Failed to install helm chart: Chart path is invalid"}`,
			error:            errors.New("Chart path is invalid"),
			httpStatusCode:   http.StatusBadRequest,
		},
		{
			name:             "Successful install returns release info in JSON format",
			installedSecret:  fakeSecret,
			httpStatusCode:   http.StatusCreated,
			expectedResponse: `{"metadata":{"name":"Test"}}`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.installChartAsync = fakeInstallChartAsync(&tt.installedSecret, tt.error)

			request := httptest.NewRequest("", "/foo", strings.NewReader("{}"))
			response := httptest.NewRecorder()

			handlers.HandleHelmInstallAsync(&auth.User{}, response, request)
			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != "application/json" {
				t.Errorf("content type should be application/json but got %s", response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleHelmUpgradeReleaseAsync(t *testing.T) {
	tests := []struct {
		name                string
		expectedResponse    string
		expectedContentType string
		secret              *kv1.Secret
		error
		httpStatusCode  int
		requestBody     string
		releaseName     string
		releaseNamepace string
	}{
		{
			name:                "Invalid chart path upgrade release test",
			error:               errors.New("Chart path is invalid"),
			expectedResponse:    `{"error":"Failed to upgrade helm release: Chart path is invalid"}`,
			httpStatusCode:      http.StatusBadRequest,
			expectedContentType: "application/json",
			requestBody:         `{"name":"test", "namespace": "test-namespace", "version": 1}`,
			releaseName:         "test",
			releaseNamepace:     "test-namespace",
		},
		{
			name:                "Valid chart upgrade release",
			expectedResponse:    `{"metadata":{"name":"Test"}}`,
			secret:              &fakeSecret,
			expectedContentType: "application/json",
			error:               nil,
			httpStatusCode:      http.StatusCreated,
			requestBody:         `{"name":"test", "namespace": "test-namespace"}`,
			releaseName:         "test",
			releaseNamepace:     "test-namespace",
		},
		{
			name:                "Upgrade of non exist release should return no revision found error",
			expectedResponse:    `{"error":"Failed to upgrade helm release: revision not found for provided release"}`,
			secret:              &fakeSecret,
			expectedContentType: "application/json",
			error:               actions.ErrReleaseRevisionNotFound,
			httpStatusCode:      http.StatusNotFound,
			requestBody:         `{"name":"test", "namespace": "test-namespace"}`,
			releaseName:         "test",
			releaseNamepace:     "test-namespace",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			var request *http.Request

			handlers.upgradeReleaseAsync = fakeUpgradeReleaseAsync(tt.releaseName, tt.releaseNamepace, t, tt.secret, tt.error)

			request = httptest.NewRequest("", "/foo", strings.NewReader(tt.requestBody))

			response := httptest.NewRecorder()

			handlers.HandleUpgradeReleaseAsync(&auth.User{}, response, request)

			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != tt.expectedContentType {
				t.Errorf("content type should be %s but got %s", tt.expectedContentType, response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleHelmUnInstallAsync(t *testing.T) {
	tests := []struct {
		name             string
		expectedResponse string
		installedSecret  kv1.Secret
		error
		httpStatusCode int
	}{
		{
			name:             "Error occurred",
			expectedResponse: `{"error":"Failed to install helm chart: Chart path is invalid"}`,
			error:            errors.New("Chart path is invalid"),
			httpStatusCode:   http.StatusBadRequest,
		},
		{
			name:             "Successful uninstall returns secret info",
			installedSecret:  fakeSecret,
			httpStatusCode:   http.StatusCreated,
			expectedResponse: `{"metadata":{"name":"Test"}}`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.installChartAsync = fakeInstallChartAsync(&tt.installedSecret, tt.error)

			request := httptest.NewRequest("", "/foo", strings.NewReader("{}"))
			response := httptest.NewRecorder()

			handlers.HandleHelmInstallAsync(&auth.User{}, response, request)
			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != "application/json" {
				t.Errorf("content type should be application/json but got %s", response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestHelmHandlers_HandleHelmInstallAsyncNoRepo(t *testing.T) {
	tests := []struct {
		name             string
		requestBody      string
		expectedResponse string
		installedSecret  kv1.Secret
		error
		httpStatusCode int
	}{
		{
			name:             "Invalid JSON request",
			requestBody:      `{invalid}`,
			expectedResponse: `{"error":"Failed to parse request: invalid character 'i' looking for beginning of object key string"}`,
			httpStatusCode:   http.StatusBadRequest,
		},
		{
			name:             "Error occurred during chart install from URL",
			requestBody:      `{"name":"test-release","namespace":"default","chart_url":"http://ghcr.io/test/chart","noRepo":true}`,
			expectedResponse: `{"error":"Failed to install helm chart: Chart path is invalid"}`,
			error:            errors.New("Chart path is invalid"),
			httpStatusCode:   http.StatusBadRequest,
		},
		{
			name:             "Successful chart install from URL returns secret info",
			requestBody:      `{"name":"test-release","namespace":"default","chart_url":"oci://ghcr.io/test/chart","noRepo":true}`,
			installedSecret:  fakeSecret,
			httpStatusCode:   http.StatusCreated,
			expectedResponse: `{"metadata":{"name":"Test"}}`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handlers := fakeHelmHandler()
			handlers.installChartFromURL = fakeInstallChartFromURL(&tt.installedSecret, tt.error)

			request := httptest.NewRequest("POST", "/api/helm/release/async", strings.NewReader(tt.requestBody))
			request.Header.Set("Content-Type", "application/json")
			response := httptest.NewRecorder()

			handlers.HandleHelmInstallAsync(&auth.User{}, response, request)
			if response.Code != tt.httpStatusCode {
				t.Errorf("response code should be %v but got %v", tt.httpStatusCode, response.Code)
			}
			if response.Header().Get("Content-Type") != "application/json" {
				t.Errorf("content type should be application/json but got %s", response.Header().Get("Content-Type"))
			}
			if response.Body.String() != tt.expectedResponse {
				t.Errorf("response body not matching expected is %s and received is %s", tt.expectedResponse, response.Body.String())
			}
		})
	}
}

func TestDetermineErrorStatusCode(t *testing.T) {
	tests := []struct {
		name     string
		err      error
		expected int
	}{
		{"actions ErrReleaseNotFound", actions.ErrReleaseNotFound, http.StatusNotFound},
		{"driver ErrReleaseNotFound", driver.ErrReleaseNotFound, http.StatusNotFound},
		{"actions ErrReleaseRevisionNotFound", actions.ErrReleaseRevisionNotFound, http.StatusNotFound},
		{"driver ErrNoDeployedReleases", driver.ErrNoDeployedReleases, http.StatusNotFound},
		{"wrapped driver ErrReleaseNotFound", fmt.Errorf("wrap: %w", driver.ErrReleaseNotFound), http.StatusNotFound},
		{"invalid chart URL", fmt.Errorf("invalid chart URL: foo"), http.StatusBadRequest},
		{"Chart path is invalid", errors.New("Chart path is invalid"), http.StatusBadRequest},
		{"invalid revision", errors.New("Revision no. should be more than 0"), http.StatusBadRequest},
		{"unknown error", errors.New("something broke"), http.StatusBadGateway},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := determineErrorStatusCode(tt.err)
			if got != tt.expected {
				t.Errorf("determineErrorStatusCode() = %d, want %d", got, tt.expected)
			}
		})
	}
}
