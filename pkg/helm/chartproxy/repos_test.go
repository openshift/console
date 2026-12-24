package chartproxy

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"reflect"
	"strings"
	"testing"
	"time"

	helmrepo "helm.sh/helm/v4/pkg/repo/v1"
	v1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/dynamic"
	fakeclient "k8s.io/client-go/dynamic/fake"
	k8sfake "k8s.io/client-go/kubernetes/fake"
	fakeclienttest "k8s.io/client-go/testing"
	"k8s.io/klog/v2"
	"sigs.k8s.io/yaml"

	"github.com/openshift/console/pkg/helm/actions/fake"
	"github.com/openshift/console/pkg/helm/fetcherr"
	"github.com/openshift/console/pkg/helm/utils"
	"github.com/stretchr/testify/require"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

type apiError struct {
	verb     string
	resource string
	msg      string
}

type RoundTripFunc func(req *http.Request) *http.Response

func (f RoundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req), nil
}

func onlyResult(obj interface{}, err error) interface{} {
	return obj
}

func TestValidateRepoURL(t *testing.T) {
	tests := []struct {
		name        string
		rawURL      string
		wantErr     bool
		errContains string
	}{
		{
			name:    "valid public HTTPS URL with IP",
			rawURL:  "https://8.8.8.8/repo",
			wantErr: false,
		},
		{
			name:    "valid public HTTP URL with IP",
			rawURL:  "http://8.8.8.8/repo",
			wantErr: false,
		},
		{
			name:        "rejects file scheme",
			rawURL:      "file:///etc/passwd",
			wantErr:     true,
			errContains: "unsupported URL scheme",
		},
		{
			name:        "rejects gopher scheme",
			rawURL:      "gopher://evil.com",
			wantErr:     true,
			errContains: "unsupported URL scheme",
		},
		{
			name:        "rejects ftp scheme",
			rawURL:      "ftp://evil.com/repo",
			wantErr:     true,
			errContains: "unsupported URL scheme",
		},
		{
			name:        "rejects loopback IPv4",
			rawURL:      "http://127.0.0.1/index.yaml",
			wantErr:     true,
			errContains: "loopback",
		},
		{
			name:        "rejects loopback IPv6",
			rawURL:      "http://[::1]/index.yaml",
			wantErr:     true,
			errContains: "loopback",
		},
		{
			name:        "rejects localhost",
			rawURL:      "http://localhost/index.yaml",
			wantErr:     true,
			errContains: "loopback",
		},
		{
			name:        "rejects unspecified IPv4",
			rawURL:      "http://0.0.0.0/index.yaml",
			wantErr:     true,
			errContains: "unspecified",
		},
		{
			name:        "rejects unspecified IPv6",
			rawURL:      "http://[::]/index.yaml",
			wantErr:     true,
			errContains: "unspecified",
		},
		{
			name:    "allows RFC1918 10.x",
			rawURL:  "http://10.0.0.1/index.yaml",
			wantErr: false,
		},
		{
			name:    "allows RFC1918 172.16.x",
			rawURL:  "http://172.16.0.1/index.yaml",
			wantErr: false,
		},
		{
			name:    "allows RFC1918 192.168.x",
			rawURL:  "http://192.168.1.1/index.yaml",
			wantErr: false,
		},
		{
			name:    "allows link-local",
			rawURL:  "http://169.254.1.1/index.yaml",
			wantErr: false,
		},
		{
			name:    "allows ipv6 link-local",
			rawURL:  "http://[fe80::1]/index.yaml",
			wantErr: false,
		},
		{
			name:    "allows CGNAT",
			rawURL:  "http://100.64.0.1/index.yaml",
			wantErr: false,
		},
		{
			name:        "rejects cloud metadata",
			rawURL:      "http://169.254.169.254/latest/meta-data",
			wantErr:     true,
			errContains: "metadata",
		},
		{
			name:        "rejects this network",
			rawURL:      "http://0.1.2.3/index.yaml",
			wantErr:     true,
			errContains: "0.0.0.0/8",
		},
		{
			name:        "rejects kubernetes hostname",
			rawURL:      "https://kubernetes.default/charts",
			wantErr:     true,
			errContains: "Kubernetes",
		},
		{
			name:        "rejects kubernetes API service",
			rawURL:      "https://kubernetes.default.svc.cluster.local/charts",
			wantErr:     true,
			errContains: "Kubernetes",
		},
		{
			name:    "allows cluster service hostname",
			rawURL:  "https://myrepo.default.svc.cluster.local/charts",
			wantErr: false,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			u, err := url.Parse(tt.rawURL)
			require.NoError(t, err)
			err = validateRepoURL(context.Background(), u)
			if tt.wantErr {
				require.Error(t, err)
				if tt.errContains != "" {
					require.ErrorContains(t, err, tt.errContains)
				}
			} else {
				require.NoError(t, err)
			}
		})
	}
}

func TestValidateRepoURLPropagatesContext(t *testing.T) {
	t.Cleanup(func() { utils.SetRequestHostLookupForTest(nil) })

	type ctxKey struct{}
	ctx := context.WithValue(context.Background(), ctxKey{}, "repo-lookup")
	utils.SetRequestHostLookupForTest(func(got context.Context, host string) ([]net.IP, error) {
		require.Equal(t, "repo-lookup", got.Value(ctxKey{}))
		require.Equal(t, "charts.example.com", host)
		return []net.IP{net.ParseIP("203.0.113.5")}, nil
	})

	u, err := url.Parse("https://charts.example.com/repo")
	require.NoError(t, err)
	require.NoError(t, validateRepoURL(ctx, u))
}

func noopURLValidator(_ context.Context, _ *url.URL) error { return nil }

func TestHelmRepoGetter_List(t *testing.T) {
	tests := []struct {
		name                        string
		HelmChartRepoCRSInCluster   int
		expectedRepoName            []string
		namespace                   string
		HelmChartRepoCRSInNamespace int
		expectedRepoNameInNamespace []string
		apiErrors                   []apiError
	}{
		{
			name:                      "return 2 repos found in cluster",
			HelmChartRepoCRSInCluster: 2,
			expectedRepoName:          []string{"sample-repo-1", "sample-repo-2"},
		},
		{
			name:                      "return 1 repo found in cluster",
			HelmChartRepoCRSInCluster: 1,
			expectedRepoName:          []string{"sample-repo-1"},
		},
		{
			name:                        "return 1 repos found in cluster and 1 in namespace",
			HelmChartRepoCRSInCluster:   1,
			expectedRepoName:            []string{"sample-cluster-repo-1"},
			HelmChartRepoCRSInNamespace: 1,
			expectedRepoNameInNamespace: []string{"sample-namespace-repo-1"},
			namespace:                   "test-namespace",
		},
		{
			name:                      "return no repos when none are declared in cluster",
			HelmChartRepoCRSInCluster: 0,
			expectedRepoName:          []string{},
		},
		{
			name:                      "return no repos in case of k8s list error",
			HelmChartRepoCRSInCluster: 2,
			expectedRepoName:          []string{},
			apiErrors: []apiError{
				{
					verb:     "list",
					resource: "helmchartrepositories",
					msg:      "foo",
				},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var indexFileContentsCluster []string
			for i := 0; i < tt.HelmChartRepoCRSInCluster; i++ {
				indexFileContentsCluster = append(indexFileContentsCluster, "")
			}
			var indexFileContenntsNamespace []string
			for i := 0; i < tt.HelmChartRepoCRSInNamespace; i++ {
				indexFileContenntsNamespace = append(indexFileContenntsNamespace, "")
			}
			var client dynamic.Interface
			if len(indexFileContenntsNamespace) > 0 {
				client = fake.K8sDynamicClientMultipleNamespace(tt.namespace, indexFileContentsCluster, indexFileContenntsNamespace)
			} else {
				client = fake.K8sDynamicClient("helm.openshift.io/v1beta1", "HelmChartRepository", "", indexFileContentsCluster...)
			}
			for _, apiError := range tt.apiErrors {
				client.(*fakeclient.FakeDynamicClient).PrependReactor(apiError.verb, apiError.resource, func(action fakeclienttest.Action) (handled bool, ret runtime.Object, err error) {
					return true, nil, errors.New(apiError.msg)
				})
			}
			repoGetter := &helmRepoGetter{Client: client, validateURL: noopURLValidator}
			repos, _, err := repoGetter.List(tt.namespace)
			if err != nil {
				t.Error(err)
			}

			if len(repos) != len(tt.expectedRepoName)+len(tt.expectedRepoNameInNamespace) {
				t.Errorf("expected num of repos: %d received %d", len(tt.expectedRepoName), len(repos))
			}
			for i, expectedName := range tt.expectedRepoName {
				if repos[i].Name != expectedName {
					t.Errorf("Repo name mismatch expected is %s received %s", expectedName, repos[i].Name)
				}
			}
			for i, expectedName := range tt.expectedRepoNameInNamespace {
				index := len(tt.expectedRepoName) + i
				if repos[index].Name != expectedName {
					t.Errorf("Repo name mismatch expected is %s received %s", expectedName, repos[index].Name)
				}
			}
		})
	}
}

func TestHelmRepoGetter_ListErrors(t *testing.T) {
	tests := []struct {
		name                    string
		helmCRS                 []*unstructured.Unstructured
		expectedRepoName        []string
		expectedConfigErrorRepo []string
		apiErrors               []apiError
		namespace               string
	}{
		{
			name: "skip repo that refer non-existent config map",
			helmCRS: []*unstructured.Unstructured{
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo1",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo.com/bar",
								"ca": map[string]interface{}{
									"name": "fooConfigMap",
								},
							},
						},
					},
				},
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo2",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo2.com/bar",
							},
						},
					},
				},
			},
			expectedRepoName:        []string{"repo2"},
			expectedConfigErrorRepo: []string{"repo1"},
		},
		{
			name: "skip repo that refer config map that cannot be accessed",
			helmCRS: []*unstructured.Unstructured{
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo1",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo.com/bar",
								"ca": map[string]interface{}{
									"name": "fooConfigMap",
								},
							},
						},
					},
				},
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo2",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo2.com/bar",
							},
						},
					},
				},
			},
			apiErrors: []apiError{
				{
					verb:     "get",
					resource: "configmaps",
					msg:      "foo",
				},
			},
			expectedRepoName:        []string{"repo2"},
			expectedConfigErrorRepo: []string{"repo1"},
		},
		{
			name: "skip repo that refer secret that cannot be accessed",
			helmCRS: []*unstructured.Unstructured{
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo1",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo.com/bar",
								"tlsClientConfig": map[string]interface{}{
									"name": "fooSecret",
								},
							},
						},
					},
				},
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo2",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo2.com/bar",
							},
						},
					},
				},
			},
			apiErrors: []apiError{
				{
					verb:     "get",
					resource: "secrets",
					msg:      "foo",
				},
			},
			expectedRepoName:        []string{"repo2"},
			expectedConfigErrorRepo: []string{"repo1"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := fake.K8sDynamicClientFromCRs(tt.helmCRS...)
			coreClient := k8sfake.NewSimpleClientset()
			for _, apiError := range tt.apiErrors {
				coreClient.PrependReactor(apiError.verb, apiError.resource, func(action fakeclienttest.Action) (handled bool, ret runtime.Object, err error) {
					return true, nil, errors.New(apiError.msg)
				})
			}
			repoGetter := NewRepoGetter(client, coreClient.CoreV1())
			repos, configErrors, err := repoGetter.List(tt.namespace)
			if err != nil {
				t.Error(err)
			}
			if len(repos) != len(tt.expectedRepoName) {
				t.Errorf("Expected %v repos, but got %v", len(tt.expectedRepoName), len(repos))
			}
			for i, repoName := range tt.expectedRepoName {
				if repoName != repos[i].Name {
					t.Errorf("Expected %v but got %v", repoName, repos[i].Name)
				}
			}
			if len(configErrors) != len(tt.expectedConfigErrorRepo) {
				t.Fatalf("Expected %v config errors, but got %v", len(tt.expectedConfigErrorRepo), len(configErrors))
			}
			for i, expectedName := range tt.expectedConfigErrorRepo {
				if configErrors[i].Name != expectedName {
					t.Errorf("Expected config error repo %v but got %v", expectedName, configErrors[i].Name)
				}
				if configErrors[i].Error == "" {
					t.Errorf("Expected non-empty error message for repo %v", expectedName)
				}
			}
		})
	}
}

func TestIndexFileURL(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want string
	}{
		{name: "appends index to a path without a slash", raw: "https://example.com/charts", want: "https://example.com/charts/index.yaml"},
		{name: "appends index to a path with a trailing slash", raw: "https://example.com/charts/", want: "https://example.com/charts/index.yaml"},
		{name: "leaves an existing index unchanged", raw: "https://example.com/charts/index.yaml", want: "https://example.com/charts/index.yaml"},
		{name: "leaves an encoded index suffix unchanged", raw: "https://example.com/charts/index%2Eyaml", want: "https://example.com/charts/index%2Eyaml"},
		{name: "preserves a query on an existing index", raw: "https://example.com/charts/index.yaml?foo=bar", want: "https://example.com/charts/index.yaml?foo=bar"},
		{name: "preserves a fragment on an existing index", raw: "https://example.com/index.yaml#section", want: "https://example.com/index.yaml#section"},
		{name: "appends index when the suffix is only in the query", raw: "https://example.com/secret?x=/index.yaml", want: "https://example.com/secret/index.yaml?x=/index.yaml"},
		{name: "appends index when the suffix is only in the fragment", raw: "https://example.com/secret#/index.yaml", want: "https://example.com/secret/index.yaml#/index.yaml"},
		{name: "appends index to an IPv6 repository path", raw: "http://[2001:db8::1]/repo", want: "http://[2001:db8::1]/repo/index.yaml"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			u, err := url.Parse(tt.raw)
			require.NoError(t, err)
			require.Equal(t, tt.want, indexFileURL(u))
		})
	}
}

func TestHelmRepo_IndexFile(t *testing.T) {
	tests := []struct {
		name              string
		url               string
		httpCode          int
		indexFile         string
		expectedIndexFile string
		err               bool
	}{
		{
			name:      "return index file",
			indexFile: "testdata/sampleRepoIndex.yaml",
			httpCode:  200,
		},
		{
			name: "return error when host not exists",
			url:  "http://foo.com",
			err:  true,
		},
		{
			name:      "return error when index not found",
			indexFile: "testdata/sampleRepoIndex.yaml",
			httpCode:  404,
			err:       true,
		},
		{
			name:              "return resolved index file",
			indexFile:         "testdata/sampleRepoIndexWithRelativeURLs.yaml",
			expectedIndexFile: "testdata/sampleRepoIndex.yaml",
			httpCode:          200,
			err:               false,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {

			repoGetter := &helmRepoGetter{
				Client:      fake.K8sDynamicClient("helm.openshift.io/v1beta1", "HelmChartRepository", ""),
				validateURL: validateRepoURL,
			}
			url := tt.url

			if url == "" {
				url = "https://redhat-developer.github.com/redhat-helm-charts/charts/"
			}
			repoCR := unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "helm.openshift.io/v1beta1",
					"kind":       "HelmChartRepository",
					"metadata": map[string]interface{}{
						"namespace": "",
						"name":      "repo1",
					},
					"spec": map[string]interface{}{
						"connectionConfig": map[string]interface{}{
							"url": url,
						},
					},
				},
			}
			repo, err := repoGetter.unmarshallConfig(repoCR, "", true)
			if err != nil {
				t.Error(err)
			}
			if tt.url == "" {
				repo.httpClient = func() (*http.Client, error) {
					return &http.Client{
						Transport: RoundTripFunc(func(req *http.Request) *http.Response {
							resp := &http.Response{
								StatusCode: tt.httpCode,
							}
							if tt.indexFile != "" {
								r, err := os.Open(tt.indexFile)
								if err != nil {
									t.Error(err)
								}
								resp.Body = io.NopCloser(r)
							}
							return resp
						}),
					}, nil
				}
			}
			index, err := repo.IndexFile(false)
			if tt.err && err == nil {
				t.Errorf("Expected error %v but got %v", tt.err, err)
			}

			if err == nil && tt.indexFile != "" {
				expectedIndexPath := tt.indexFile
				if tt.expectedIndexFile != "" {
					expectedIndexPath = tt.expectedIndexFile
				}
				data, err := os.ReadFile(expectedIndexPath)
				if err != nil {
					t.Error(err)
				}
				expectedIndex := &helmrepo.IndexFile{}
				err = yaml.UnmarshalStrict(data, expectedIndex)
				if err != nil {
					t.Error(err)
				}

				if !reflect.DeepEqual(expectedIndex.Entries, index.Entries) {
					t.Errorf("Expected index %v but got %v", expectedIndex, index)
				}
			}
		})
	}
}

func TestHelmRepoGetter_SkipDisabled(t *testing.T) {
	tests := []struct {
		name          string
		helmCRS       []*unstructured.Unstructured
		expectedRepos map[string]bool
		apiErrors     []apiError
		namespace     string
	}{
		{
			name: "return only enabled helm repos",
			helmCRS: []*unstructured.Unstructured{
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo1",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo.com/bar",
							},
							"disabled": true,
						},
					},
				},
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo2",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo2.com/bar",
							},
						},
					},
				},
			},
			expectedRepos: map[string]bool{"repo1": true, "repo2": false},
		},
		{
			name: "return empty list if no helm repos are enabled",
			helmCRS: []*unstructured.Unstructured{
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo1",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo.com/bar",
							},
							"disabled": true,
						},
					},
				},
				{
					Object: map[string]interface{}{
						"apiVersion": "helm.openshift.io/v1beta1",
						"kind":       "HelmChartRepository",
						"metadata": map[string]interface{}{
							"namespace": "",
							"name":      "repo2",
						},
						"spec": map[string]interface{}{
							"connectionConfig": map[string]interface{}{
								"url": "http://foo2.com/bar",
							},
							"disabled": true,
						},
					},
				},
			},
			expectedRepos: map[string]bool{"repo1": true, "repo2": true},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := fake.K8sDynamicClientFromCRs(tt.helmCRS...)
			coreClient := k8sfake.NewSimpleClientset()
			repoGetter := NewRepoGetter(client, coreClient.CoreV1())
			repos, _, err := repoGetter.List(tt.namespace)
			if err != nil {
				t.Error(err)
			}
			if len(repos) != len(tt.expectedRepos) {
				t.Errorf("Expected %v repos, but got %v", len(tt.expectedRepos), len(repos))
			}
			for _, helmRepo := range repos {
				disabled, exist := tt.expectedRepos[helmRepo.Name]
				if !exist {
					t.Errorf("Specified repo should not exist in the response: %s", helmRepo.Name)
				}
				if disabled != helmRepo.Disabled {
					t.Errorf("Expected %v but got %v", disabled, helmRepo.Disabled)
				}
			}
		})
	}
}

func TestHelmRepoGetter_unmarshallConfig(t *testing.T) {
	if err := setupTestWithTls(); err != nil {
		panic(err)
	}
	tests := []struct {
		name             string
		helmCRS          *unstructured.Unstructured
		repoName         string
		wantsErrMsg      string
		createSecret     bool
		namespace        string
		createNamespace  bool
		clusterScoped    bool
		skipIPValidation bool
	}{
		{
			name: "Namespace present",
			helmCRS: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "helm.openshift.io/v1beta1",
					"kind":       "ProjectHelmChartRepository",
					"metadata": map[string]interface{}{
						"namespace": "",
						"name":      "repo4",
					},
					"spec": map[string]interface{}{
						"connectionConfig": map[string]interface{}{
							"url": "https://localhost:9553",
							"tlsClientConfig": map[string]interface{}{
								"name":      "fooSecret",
								"namespace": "testing",
							},
						},
					},
				},
			},
			repoName:         "repo4",
			wantsErrMsg:      "",
			createSecret:     true,
			namespace:        "testing",
			createNamespace:  true,
			clusterScoped:    false,
			skipIPValidation: true,
		},
		{
			name: "Namespace not present",
			helmCRS: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "helm.openshift.io/v1beta1",
					"kind":       "ProjectHelmChartRepository",
					"metadata": map[string]interface{}{
						"namespace": "",
						"name":      "repo5",
					},
					"spec": map[string]interface{}{
						"connectionConfig": map[string]interface{}{
							"url": "https://localhost:9553",
							"tlsClientConfig": map[string]interface{}{
								"name": "fooSecret",
							},
						},
					},
				},
			},
			repoName:         "repo5",
			wantsErrMsg:      "",
			createSecret:     true,
			createNamespace:  false,
			clusterScoped:    false,
			skipIPValidation: true,
		},
		{
			name: "HTTPS is required for cluster-scoped repositories using basic authentication",
			helmCRS: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "helm.openshift.io/v1beta1",
					"kind":       "HelmChartRepository",
					"metadata": map[string]interface{}{
						"namespace": "",
						"name":      "repo6",
					},
					"spec": map[string]interface{}{
						"connectionConfig": map[string]interface{}{
							"url": "http://10.1.2.3:9553",
							"basicAuthConfig": map[string]interface{}{
								"name":      "fooSecret",
								"namespace": "testing",
							},
						},
					},
				},
			},
			repoName:        "repo6",
			wantsErrMsg:     "Basic authentication requires HTTPS repository for security",
			createSecret:    false,
			createNamespace: false,
			clusterScoped:   true,
		},
		{
			name: "HTTPS is required for namespace-scoped repositories using basic authentication",
			helmCRS: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "helm.openshift.io/v1beta1",
					"kind":       "ProjectHelmChartRepository",
					"metadata": map[string]interface{}{
						"namespace": "testing",
						"name":      "repo7",
					},
					"spec": map[string]interface{}{
						"connectionConfig": map[string]interface{}{
							"url": "http://10.1.2.3:9553",
							"basicAuthConfig": map[string]interface{}{
								"name":      "fooSecret",
								"namespace": "testing",
							},
						},
					},
				},
			},
			repoName:        "repo7",
			wantsErrMsg:     "Basic authentication requires HTTPS repository for security",
			createSecret:    false,
			createNamespace: true,
			namespace:       "testing",
			clusterScoped:   false,
		},
		{
			name: "reject namespace-scoped repo with file:// URL",
			helmCRS: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "helm.openshift.io/v1beta1",
					"kind":       "ProjectHelmChartRepository",
					"metadata": map[string]interface{}{
						"namespace": "testing",
						"name":      "repo-file-scheme",
					},
					"spec": map[string]interface{}{
						"connectionConfig": map[string]interface{}{
							"url": "file:///etc/passwd",
						},
					},
				},
			},
			repoName:        "repo-file-scheme",
			wantsErrMsg:     "unsupported URL scheme",
			createSecret:    false,
			createNamespace: true,
			namespace:       "testing",
			clusterScoped:   false,
		},
		{
			name: "allows namespace-scoped repo with private IP",
			helmCRS: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "helm.openshift.io/v1beta1",
					"kind":       "ProjectHelmChartRepository",
					"metadata": map[string]interface{}{
						"namespace": "testing",
						"name":      "repo-private-ip",
					},
					"spec": map[string]interface{}{
						"connectionConfig": map[string]interface{}{
							"url": "http://10.0.0.1/charts",
						},
					},
				},
			},
			repoName:        "repo-private-ip",
			wantsErrMsg:     "",
			createSecret:    false,
			createNamespace: true,
			namespace:       "testing",
			clusterScoped:   false,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			objs := []runtime.Object{}
			// create a namespace if it is not same as openshift-config
			if tt.createNamespace && tt.namespace != configNamespace {
				nsSpec := &v1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: tt.namespace}}
				objs = append(objs, nsSpec)
			}
			// create a secret in required namespace
			if tt.createSecret {
				certificate, errCert := os.ReadFile("./server.crt")
				require.NoError(t, errCert)
				key, errKey := os.ReadFile("./server.key")
				require.NoError(t, errKey)
				data := map[string][]byte{
					"tls.key": key,
					"tls.crt": certificate,
				}
				secretSpec := &v1.Secret{Data: data, ObjectMeta: metav1.ObjectMeta{Name: "fooSecret", Namespace: tt.namespace}}
				objs = append(objs, secretSpec)
			}
			validator := validateRepoURL
			if tt.skipIPValidation {
				validator = noopURLValidator
			}
			repoGetter := &helmRepoGetter{
				Client:      fake.K8sDynamicClient("helm.openshift.io/v1beta1", "HelmChartRepository", ""),
				CoreClient:  k8sfake.NewSimpleClientset(objs...).CoreV1(),
				validateURL: validator,
			}
			_, err := repoGetter.unmarshallConfig(*tt.helmCRS, tt.namespace, tt.clusterScoped)
			if tt.wantsErrMsg != "" {
				require.Error(t, err)
				require.ErrorContains(t, err, tt.wantsErrMsg)
			} else {
				require.NoError(t, err)
			}
		})
	}
	err := ExecuteScript("./testdata/chartmuseum-stop.sh", true)
	require.NoError(t, err)
	err = ExecuteScript("./testdata/cleanup.sh", true)
	require.NoError(t, err)
}

func TestSetAllowLoopbackTargetsForTest(t *testing.T) {
	prev := allowLoopbackTargets
	t.Cleanup(func() { SetAllowLoopbackTargetsForTest(prev) })

	u, err := url.Parse("http://127.0.0.1/index.yaml")
	require.NoError(t, err)

	SetAllowLoopbackTargetsForTest(true)
	require.NoError(t, validateRepoURL(context.Background(), u))

	SetAllowLoopbackTargetsForTest(false)
	require.ErrorIs(t, validateRepoURL(context.Background(), u), utils.ErrDisallowedHost)
}

func TestHTTPClientRejectsLoopback(t *testing.T) {
	client, err := httpClient(nil)
	require.NoError(t, err)

	loopback, err := http.NewRequest(http.MethodGet, "http://127.0.0.1/index.yaml", nil)
	require.NoError(t, err)
	original, err := http.NewRequest(http.MethodGet, "http://charts.example.com/charts", nil)
	require.NoError(t, err)
	require.ErrorIs(t, client.CheckRedirect(loopback, []*http.Request{original}), utils.ErrDisallowedHost)

	private, err := http.NewRequest(http.MethodGet, "http://10.0.0.1/index.yaml", nil)
	require.NoError(t, err)
	require.NoError(t, client.CheckRedirect(private, []*http.Request{original}))

	proxy := client.Transport.(*http.Transport).Proxy
	_, err = proxy(loopback)
	require.ErrorIs(t, err, utils.ErrDisallowedHost)
	_, err = proxy(private)
	require.NoError(t, err)

	repoURL, err := url.Parse("http://127.0.0.1:1/charts")
	require.NoError(t, err)
	_, err = (helmRepo{Name: "loopback", URL: repoURL, httpClient: func() (*http.Client, error) {
		return httpClient(nil)
	}}).IndexFile(false)
	require.ErrorIs(t, err, utils.ErrDisallowedHost)
}

func TestHTTPClientRejectsResolvedDisallowedHost(t *testing.T) {
	t.Cleanup(func() { utils.SetRequestHostLookupForTest(nil) })
	utils.SetRequestHostLookupForTest(func(ctx context.Context, host string) ([]net.IP, error) {
		switch host {
		case "loop.example.com":
			return []net.IP{net.ParseIP("127.0.0.1")}, nil
		case "repo.example.com":
			return []net.IP{net.ParseIP("10.1.2.3")}, nil
		default:
			return nil, &net.DNSError{Err: "no such host", Name: host, IsNotFound: true}
		}
	})

	client, err := httpClient(nil)
	require.NoError(t, err)
	original, err := http.NewRequest(http.MethodGet, "http://charts.example.com/charts", nil)
	require.NoError(t, err)
	proxy := client.Transport.(*http.Transport).Proxy

	disallowed, err := http.NewRequest(http.MethodGet, "http://loop.example.com/index.yaml", nil)
	require.NoError(t, err)
	require.ErrorIs(t, client.CheckRedirect(disallowed, []*http.Request{original}), utils.ErrDisallowedHost)
	_, err = proxy(disallowed)
	require.ErrorIs(t, err, utils.ErrDisallowedHost)

	allowed, err := http.NewRequest(http.MethodGet, "http://repo.example.com/index.yaml", nil)
	require.NoError(t, err)
	require.NoError(t, client.CheckRedirect(allowed, []*http.Request{original}))
	_, err = proxy(allowed)
	require.NoError(t, err)
}

func TestHTTPClientRedirectKeepsIndexShape(t *testing.T) {
	client, err := httpClient(nil)
	require.NoError(t, err)

	httpsOrig, err := http.NewRequest(http.MethodGet, "https://charts.example.com/index.yaml", nil)
	require.NoError(t, err)
	moved, err := http.NewRequest(http.MethodGet, "https://10.1.2.3/mirror/index.yaml?cache=1", nil)
	require.NoError(t, err)
	require.NoError(t, client.CheckRedirect(moved, []*http.Request{httpsOrig}))

	secret, err := http.NewRequest(http.MethodGet, "https://10.1.2.3/secret", nil)
	require.NoError(t, err)
	require.EqualError(t, client.CheckRedirect(secret, []*http.Request{httpsOrig}), "invalid index URL")

	spoof, err := http.NewRequest(http.MethodGet, "https://10.1.2.3/secret?x=/index.yaml", nil)
	require.NoError(t, err)
	require.EqualError(t, client.CheckRedirect(spoof, []*http.Request{httpsOrig}), "invalid index URL")

	down, err := http.NewRequest(http.MethodGet, "http://10.1.2.3/index.yaml", nil)
	require.NoError(t, err)
	// HTTPSDowngraded walks Response.Request back to the first request.
	down.Response = &http.Response{Request: httpsOrig}
	require.EqualError(t, client.CheckRedirect(down, []*http.Request{httpsOrig}), "redirect from https to http is not allowed")

	httpOrig, err := http.NewRequest(http.MethodGet, "http://charts.example.com/index.yaml", nil)
	require.NoError(t, err)
	httpMoved, err := http.NewRequest(http.MethodGet, "http://10.1.2.3/other/index.yaml", nil)
	require.NoError(t, err)
	require.NoError(t, client.CheckRedirect(httpMoved, []*http.Request{httpOrig}))
}

func TestHTTPClientAllowsReleaseAssetIndex(t *testing.T) {
	t.Cleanup(func() { utils.SetRequestHostLookupForTest(nil) })
	utils.SetRequestHostLookupForTest(func(context.Context, string) ([]net.IP, error) {
		return []net.IP{net.ParseIP("8.8.8.8")}, nil
	})

	client, err := httpClient(nil)
	require.NoError(t, err)
	original, err := http.NewRequest(http.MethodGet, "https://charts.example.com/index.yaml", nil)
	require.NoError(t, err)

	asset, err := http.NewRequest(http.MethodGet, "https://release-assets.githubusercontent.com/github-production-release-asset/1/uuid?rscd=attachment%3B%20filename%3Dindex.yaml", nil)
	require.NoError(t, err)
	require.NoError(t, client.CheckRedirect(asset, []*http.Request{original}))

	chart, err := http.NewRequest(http.MethodGet, "https://release-assets.githubusercontent.com/github-production-release-asset/1/uuid?rscd=attachment%3B%20filename%3Da.tgz", nil)
	require.NoError(t, err)
	require.EqualError(t, client.CheckRedirect(chart, []*http.Request{original}), "invalid index URL")

	elsewhere, err := http.NewRequest(http.MethodGet, "https://10.1.2.3/secret?rscd=attachment%3B%20filename%3Dindex.yaml", nil)
	require.NoError(t, err)
	require.EqualError(t, client.CheckRedirect(elsewhere, []*http.Request{original}), "invalid index URL")
}

func TestOCIHTTPClientAllowsCDNBlobRedirect(t *testing.T) {
	client, err := ociHTTPClient(nil)
	require.NoError(t, err)

	registry, err := http.NewRequest(http.MethodGet, "https://registry-1.docker.io/v2/bitnamicharts/nginx/blobs/sha256:abc", nil)
	require.NoError(t, err)
	// Docker Hub redirects blob fetches to CloudFront; path is not index-shaped.
	cdn, err := http.NewRequest(http.MethodGet, "https://production.cloudfront.docker.com/registry-v2/docker/registry/v2/blobs/sha256/23/2336da8c5c33df28f1344cb5e8cdc915c6de7dce364ac9cadd6d1c9d99ffe462/data?Expires=1&Signature=x&Key-Pair-Id=K", nil)
	require.NoError(t, err)
	require.NoError(t, client.CheckRedirect(cdn, []*http.Request{registry}))

	down, err := http.NewRequest(http.MethodGet, "http://production.cloudfront.docker.com/registry-v2/blobs/sha256:abc", nil)
	require.NoError(t, err)
	down.Response = &http.Response{Request: registry}
	require.EqualError(t, client.CheckRedirect(down, []*http.Request{registry}), "redirect from https to http is not allowed")

	loopback, err := http.NewRequest(http.MethodGet, "https://127.0.0.1/v2/blobs/sha256:abc", nil)
	require.NoError(t, err)
	require.ErrorIs(t, client.CheckRedirect(loopback, []*http.Request{registry}), utils.ErrDisallowedHost)
}

func TestHelmRepo_IndexFileSanitizesFetchErrors(t *testing.T) {
	t.Run("closed port matches a missing index", func(t *testing.T) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		require.NoError(t, err)
		addr := ln.Addr().String()
		require.NoError(t, ln.Close())

		u, err := url.Parse("http://" + addr + "/charts")
		require.NoError(t, err)
		repo := helmRepo{
			Name: "closed",
			URL:  u,
			httpClient: func() (*http.Client, error) {
				return &http.Client{Timeout: time.Second}, nil
			},
		}
		_, err = repo.IndexFile(false)
		require.ErrorIs(t, err, fetcherr.ErrIndexFileNotFound)
		require.NotContains(t, err.Error(), "refused")
		require.NotContains(t, err.Error(), addr)
	})

	t.Run("http 404 matches a missing index and drops the body", func(t *testing.T) {
		const body = "SECRET_PAYLOAD not found"
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, body, http.StatusNotFound)
		}))
		t.Cleanup(server.Close)

		_, err := indexFromTestServer(t, server)
		require.ErrorIs(t, err, fetcherr.ErrIndexFileNotFound)
		require.NotContains(t, err.Error(), "SECRET_PAYLOAD")
		require.NotContains(t, err.Error(), "404")
	})

	t.Run("authentication does not include status or body", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("WWW-Authenticate", `Basic realm="SECRET_PAYLOAD"`)
			http.Error(w, "SECRET_PAYLOAD", http.StatusUnauthorized)
		}))
		t.Cleanup(server.Close)

		_, err := indexFromTestServer(t, server)
		require.ErrorIs(t, err, fetcherr.ErrIndexAuthentication)
		require.NotContains(t, err.Error(), "SECRET_PAYLOAD")
		require.NotContains(t, err.Error(), "401")
	})

	t.Run("non-index body is not returned", func(t *testing.T) {
		const body = "token: SECRET_PAYLOAD\n: not-yaml"
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(body))
		}))
		t.Cleanup(server.Close)

		_, err := indexFromTestServer(t, server)
		require.ErrorIs(t, err, fetcherr.ErrIndexNotHelm)
		require.NotContains(t, err.Error(), "SECRET_PAYLOAD")
		require.NotContains(t, err.Error(), "not-yaml")
	})

	t.Run("non-index document is not echoed", func(t *testing.T) {
		const body = "kind: Secret\ndata:\n  token: SECRET_PAYLOAD\n"
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(body))
		}))
		t.Cleanup(server.Close)

		index, err := indexFromTestServer(t, server)
		require.NoError(t, err)
		encoded, err := yaml.Marshal(index)
		require.NoError(t, err)
		require.NotContains(t, string(encoded), "SECRET_PAYLOAD")
		require.Empty(t, index.Entries)
	})
}

func indexFromTestServer(t *testing.T, server *httptest.Server) (*helmrepo.IndexFile, error) {
	t.Helper()
	u, err := url.Parse(server.URL)
	require.NoError(t, err)
	repo := helmRepo{
		Name: "fixture",
		URL:  u,
		httpClient: func() (*http.Client, error) {
			return server.Client(), nil
		},
	}
	return repo.IndexFile(false)
}

func ExecuteScript(filepath string, waitForCompletion bool) error {
	tlsCmd := exec.Command(filepath)
	tlsCmd.Stdout = os.Stdout
	tlsCmd.Stderr = os.Stderr
	err := tlsCmd.Start()
	if err != nil {
		bytes, _ := io.ReadAll(os.Stderr)
		return fmt.Errorf("Error starting command :%s:%s:%w", filepath, string(bytes), err)
	}
	if waitForCompletion {
		err = tlsCmd.Wait()
		if err != nil {
			bytes, _ := io.ReadAll(os.Stderr)
			return fmt.Errorf("Error waiting command :%s:%s:%w", filepath, string(bytes), err)
		}
	}
	return nil
}

func setupTestWithTls() error {
	if err := ExecuteScript("./testdata/downloadChartmuseum.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/createTlsSecrets.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/chartmuseum.sh", false); err != nil {
		return err
	}
	time.Sleep(5 * time.Second)
	if err := ExecuteScript("./testdata/cacertCreate.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/uploadCharts.sh", true); err != nil {
		return err
	}
	return nil
}

func TestIsInstallableOCIChartTag(t *testing.T) {
	tests := []struct {
		tag  string
		want bool
	}{
		{"1.2.3", true},
		{"1.0.0-rc.1", true},
		{"1.2.3-beta-2", true},
		{"1.0.0+build.1", true},
		{"1.0.0+build-1", true},
		{"1.0.0-att", false},
		{"1.0.0.sig", false},
		{"25.2.14-metadata", false},
		{"latest", false},
	}
	for _, test := range tests {
		t.Run(test.tag, func(t *testing.T) {
			require.Equal(t, test.want, isInstallableOCIChartTag(test.tag))
		})
	}
}

func TestLimitOCIIndexVersions(t *testing.T) {
	tags := make([]string, ociIndexMaxVersions+5)
	for i := range tags {
		tags[i] = fmt.Sprintf("%d.0.0", len(tags)-i)
	}
	got := limitOCIIndexVersions(tags, ociIndexMaxVersions)
	require.Len(t, got, ociIndexMaxVersions)
	require.Equal(t, tags[0], got[0])
	require.Equal(t, tags[ociIndexMaxVersions-1], got[len(got)-1])

	short := []string{"2.0.0", "1.0.0"}
	require.Equal(t, short, limitOCIIndexVersions(short, ociIndexMaxVersions))
}

func TestListOCISemVerTagsBoundsPagination(t *testing.T) {
	var pages int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pages++
		w.Header().Set("Content-Type", "application/json")
		if pages == 1 {
			w.Header().Set("Link", fmt.Sprintf(
				`</v2/charts/mychart/tags/list?n=%d&last=1.0.0>; rel="next"`,
				ociTagListPageSize))
			if _, err := fmt.Fprintf(w, `{"tags":["1.0.0", "latest"]}`); err != nil {
				t.Fatalf("write response: %v", err)
			}
			return
		}
		// No Link → listing stops
		if _, err := fmt.Fprintf(w, `{"tags":["2.0.0","1.0.0_build.1"]}`); err != nil {
			t.Fatalf("write response: %v", err)
		}

	}))
	defer server.Close()

	u, err := url.Parse(server.URL)
	require.NoError(t, err)
	ociRef := net.JoinHostPort(u.Hostname(), u.Port()) + "/charts/mychart"
	tags, err := listOCISemVerTags(context.Background(), ociRef, server.Client(), true, ociTagListMaxPages)
	require.NoError(t, err)
	require.Equal(t, 2, pages)
	require.Equal(t, []string{"2.0.0", "1.0.0", "1.0.0+build.1"}, tags)
}

func TestListOCISemVerTags(t *testing.T) {
	var pages int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pages++
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Link", fmt.Sprintf(
			`</v2/charts/mychart/tags/list?n=%d&last=%d>; rel="next"`,
			ociTagListPageSize, pages))
		if _, err := fmt.Fprintf(w, `{"tags":["0.0.%d"]}`, pages); err != nil {
			t.Fatalf("write response: %v", err)
		}

	}))
	defer server.Close()

	u, err := url.Parse(server.URL)
	require.NoError(t, err)
	ociRef := net.JoinHostPort(u.Hostname(), u.Port()) + "/charts/mychart"
	tags, err := listOCISemVerTags(context.Background(), ociRef, server.Client(), true, ociTagListMaxPages)
	require.NoError(t, err)
	require.Equal(t, ociTagListMaxPages, pages)
	require.Len(t, tags, ociTagListMaxPages)
	require.Equal(t, fmt.Sprintf("0.0.%d", ociTagListMaxPages), tags[0])
}

type errRoundTripper struct {
	err error
}

func (e errRoundTripper) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, e.err
}

func TestGetIndexFileLogOmitsSignedCDNURL(t *testing.T) {
	state := klog.CaptureState()
	t.Cleanup(state.Restore)

	fs := flag.NewFlagSet("test-klog", flag.ContinueOnError)
	klog.InitFlags(fs)
	require.NoError(t, fs.Set("v", "4"))

	var buf bytes.Buffer
	klog.SetOutput(&buf)
	klog.LogToStderr(false)

	signedErr := errors.New(`Get "https://cdn.example/blob?X-Amz-Signature=SECRET_PAYLOAD&Signature=also_secret": i/o timeout`)
	repoURL, err := url.Parse("oci://registry.example.com/bitnamicharts/nginx")
	require.NoError(t, err)
	hr := helmRepo{
		Name: "bitnami-nginx-oci",
		URL:  repoURL,
		httpClient: func() (*http.Client, error) {
			return &http.Client{Transport: errRoundTripper{err: signedErr}}, nil
		},
	}

	_, err = getIndexFile(hr, false)
	require.ErrorIs(t, err, fetcherr.ErrIndexFileNotFound)

	logs := buf.String()
	require.Contains(t, logs, `repository "bitnami-nginx-oci"`)
	require.NotContains(t, logs, "X-Amz-Signature")
	require.NotContains(t, logs, "Signature=")
	require.NotContains(t, logs, "SECRET_PAYLOAD")
	require.NotContains(t, logs, "registry.example.com")
	require.False(t, strings.Contains(strings.ToLower(logs), "cdn.example"))
}
