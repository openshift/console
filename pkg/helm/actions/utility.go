package actions

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"

	kv1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	v1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/labels"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/dynamic"
	corev1client "k8s.io/client-go/kubernetes/typed/core/v1"
	"k8s.io/klog/v2"

	"github.com/openshift/api/helm/v1beta1"

	"github.com/openshift/console/pkg/helm/chartproxy"
)

// constants
const (
	configNamespace         = "openshift-config"
	tlsSecretCertKey        = "tls.crt"
	tlsSecretKey            = "tls.key"
	caBundleKey             = "ca-bundle.crt"
	tlsSecretPattern        = "tlscrt-*"
	tlsKeyPattern           = "tlskey-*"
	cacertPattern           = "cacert-*"
	username                = "username"
	password                = "password"
	openshiftRepoUrl        = "https://charts.openshift.io"
	chartRepoPrefix         = "chart.openshift.io/chart-url-prefix"
	openshiftChartUrlPrefix = "https://github.com/openshift-helm-charts/"
)

type ChartInfo struct {
	Name                string
	Version             string
	RepositoryName      string
	RepositoryNamespace string
}

func findChartVersion(chartValue string) string {
	for i := 1; i < len(chartValue); i++ {
		if unicode.IsDigit(rune(chartValue[i])) && chartValue[i-1] == byte('-') {
			start := i
			var end int
			for j := i; j < len(chartValue)-1; j++ {
				if unicode.IsDigit(rune(chartValue[j])) == false && unicode.IsDigit(rune(chartValue[j+1])) == false {
					end = j - 2
				}
			}
			return chartValue[start:end]
		}
	}
	return ""
}

func getChartInfoFromIndexEntry(
	indexEntry, namespace, chartURL string) (*ChartInfo, error) {
	i := strings.LastIndex(indexEntry, "--")
	if i < 0 || i > len(indexEntry)-2 || indexEntry[0:i] == "" || indexEntry[i+2:] == "" {
		return nil, fmt.Errorf("invalid index entry %q: expected chartName--repositoryName", indexEntry)
	}

	var version string
	if strings.HasPrefix(chartURL, "oci://") {
		version = chartVersionFromURL(chartURL)
	} else {
		pathsOfUrl := strings.Split(chartURL, "/")
		version = findChartVersion(pathsOfUrl[len(pathsOfUrl)-1])
	}
	return &ChartInfo{
		RepositoryName:      indexEntry[i+2:],
		RepositoryNamespace: namespace,
		Name:                indexEntry[0:i],
		Version:             version,
	}, nil
}

// writeTempFile creates a temporary file with the given `data`. `pattern`
// is used by `os.CreateTemp` to create a file in the filesystem.
func writeTempFile(data []byte, pattern string) (*os.File, error) {
	f, createErr := os.CreateTemp("", pattern)
	if createErr != nil {
		return nil, createErr
	}

	_, writeErr := f.Write(data)
	if writeErr != nil {
		return nil, writeErr
	}

	closeErr := f.Close()
	if closeErr != nil {
		return nil, closeErr
	}

	return f, nil
}

// getChartInfoFromChartUrl returns information for the chart contained in
// the given `url`.
//
// This function works by listing all available Helm Chart repositories (either
// scoped by the given `namespace` or cluster scoped), then comparing URLs of
// all existing charts in the repository manifest to match the given `chartUrl`.
func getChartInfoFromChartUrl(
	chartUrl string,
	namespace string,
	client dynamic.Interface,
	coreClient corev1client.CoreV1Interface,
) (*ChartInfo, error) {
	repositories, _, err := chartproxy.NewRepoGetter(client, coreClient).List(namespace)
	if err != nil {
		return nil, fmt.Errorf("error listing repositories: %v", err)
	}

	urlInfo, err := url.Parse(chartUrl)
	if err != nil {
		return nil, fmt.Errorf("error parsing chart URL: %v", err)
	}
	for _, repository := range repositories {
		idx, err := repository.IndexFile(true)
		if err != nil {
			return nil, fmt.Errorf("error producing the index file of repository %q in namespace %q: %w", repository.Name, repository.Namespace, err)
		}
		for chartIndex, chartVersions := range idx.Entries {
			for _, chartVersion := range chartVersions {
				for _, url := range chartVersion.URLs {
					if chartUrl == url {
						return &ChartInfo{
							RepositoryName:      repository.Name,
							RepositoryNamespace: repository.Namespace,
							Name:                chartIndex,
							Version:             chartVersion.Version,
						}, nil
					}
				}
			}
		}
	}
	printUrl := fmt.Sprintf("%s://%s%s", urlInfo.Scheme, urlInfo.Host, urlInfo.Path)
	klog.Infof("No matching repository found for url %q in namespace %q, proceeding without repository authentication", printUrl, namespace)
	return &ChartInfo{
		Version: chartVersionFromURL(chartUrl),
	}, nil
}

// getRepositoryConnectionConfig returns the connection configuration for the
// repository with given `name` and `namespace`.
func getRepositoryConnectionConfig(
	name string,
	namespace string,
	client dynamic.Interface,
) (interface{}, bool, error) {
	// attempt to get a project scoped Helm Chart repository
	unstructuredRepository, getProjectRepositoryErr := client.Resource(helmChartRepositoryNamespaceGVK).Namespace(namespace).Get(context.TODO(), name, v1.GetOptions{})
	if getProjectRepositoryErr == nil {
		var repository v1beta1.ProjectHelmChartRepository
		err := runtime.DefaultUnstructuredConverter.FromUnstructured(unstructuredRepository.Object, &repository)
		if err != nil {
			return v1beta1.ConnectionConfig{}, false, err
		}
		//return false for icClusterScoped Repo or not
		return repository.Spec.ProjectConnectionConfig, false, nil
	}

	// attempt to get a cluster scoped Helm Chart repository
	unstructuredRepository, getClusterRepositoryErr := client.Resource(helmChartRepositoryClusterGVK).Get(context.TODO(), name, v1.GetOptions{})
	if getClusterRepositoryErr == nil {
		var repository v1beta1.HelmChartRepository
		err := runtime.DefaultUnstructuredConverter.FromUnstructured(unstructuredRepository.Object, &repository)
		if err != nil {
			return v1beta1.ConnectionConfig{}, false, err
		}
		return repository.Spec.ConnectionConfig, true, nil
	}

	// neither project or cluster scoped Helm Chart repositories have been found.
	klog.Errorf("Error listing namespace helm chart repositories: %v \nempty repository list will be used", getClusterRepositoryErr)
	return v1beta1.ConnectionConfig{}, false, getClusterRepositoryErr
}

func getSecret(ns string, name string, version int, coreclient corev1client.CoreV1Interface) (kv1.Secret, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	return getSecretWithContext(ctx, ns, name, version, coreclient)
}

func getSecretWithContext(ctx context.Context, ns string, name string, version int, coreclient corev1client.CoreV1Interface) (kv1.Secret, error) {
	selector := labels.SelectorFromSet(labels.Set{
		"owner":   "helm",
		"name":    name,
		"version": strconv.Itoa(version),
	})
	timeout := int64(60)
	secretList, err := coreclient.Secrets(ns).Watch(ctx, metav1.ListOptions{LabelSelector: selector.String(), Watch: true, TimeoutSeconds: &timeout})
	if err != nil {
		return kv1.Secret{}, err
	}
	defer secretList.Stop()

	for {
		select {
		case <-ctx.Done():
			return kv1.Secret{}, fmt.Errorf("release secret \"%s/%s\" not found: %w", ns, name, ctx.Err())

		case event, ok := <-secretList.ResultChan():
			if !ok {
				return kv1.Secret{}, fmt.Errorf("release secret \"%s/%s\"not found: watch closed", ns, name)
			}

			switch event.Type {
			case watch.Error:
				return kv1.Secret{}, apierrors.FromObject(event.Object)

			case watch.Added, watch.Modified:
				obj, ok := event.Object.(*kv1.Secret)
				if !ok || obj == nil || obj.Namespace != ns || !selector.Matches(labels.Set(obj.Labels)) {
					continue
				}

				if actionError, found := obj.Data["error"]; found {
					// Delete the Secret created to track errors on installation.
					_ = coreclient.Secrets(ns).Delete(ctx, name, v1.DeleteOptions{})
					return kv1.Secret{}, fmt.Errorf("action error: %s", string(actionError))
				}
				return *obj, nil
			}
		}
	}
}

func createSecret(ns string, name string, version int, coreclient corev1client.CoreV1Interface, err error) error {
	data := map[string][]byte{
		"error": []byte(err.Error()),
	}
	secretLabels := make(map[string]string, 0)
	secretLabels["owner"] = "helm"
	secretLabels["name"] = name
	secretLabels["version"] = strconv.Itoa(version)
	secretSpec := &kv1.Secret{Data: data, ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: ns, Labels: secretLabels}}
	_, err = coreclient.Secrets(ns).Create(context.TODO(), secretSpec, v1.CreateOptions{})
	if err != nil {
		return err
	}
	return nil
}
