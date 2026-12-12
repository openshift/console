package actions

import (
	"fmt"
	"os"

	"github.com/openshift/api/helm/v1beta1"
	"helm.sh/helm/v4/pkg/action"
	chart "helm.sh/helm/v4/pkg/chart/v2"

	"k8s.io/client-go/dynamic"
	corev1client "k8s.io/client-go/kubernetes/typed/core/v1"
)

func GetChart(url string, conf *action.Configuration, repositoryNamespace string, client dynamic.Interface, coreClient corev1client.CoreV1Interface, filesCleanup bool, indexEntry string) (*chart.Chart, error) {
	var err error
	var chartInfo *ChartInfo
	var chartLocation, chartPath string
	tlsFiles := []*os.File{}
	cmd := action.NewInstall(conf)
	if repositoryNamespace == "" {
		if err := validateChartURL(url); err != nil {
			return nil, err
		}
		chartLocation, err := locateChart(&cmd.ChartPathOptions, cmd.GetRegistryClient(), url)
		if err != nil {
			return nil, err
		}
		return loadLocatedChart(chartLocation)
	}
	// Do not fall back to getChartInfoFromChartUrl here: that walks every
	// HelmChartRepository and fetches its index (including OCI tag listing),
	// which is far too slow for chart GET. Callers that omit indexEntry should
	// use noRepo=true / GetChartFromURL, or pass chartName--repositoryName.
	chartInfo, err = getChartInfoFromIndexEntry(indexEntry, repositoryNamespace, url)
	if err != nil {
		return nil, err
	}
	// Validate the URL before setting up authentication so a rejected URL
	// returns before any temporary TLS files are created.
	if err := validateChartURL(url); err != nil {
		return nil, err
	}
	connectionConfig, isClusterScoped, err := getRepositoryConnectionConfig(chartInfo.RepositoryName, chartInfo.RepositoryNamespace, client)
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
		tlsFiles, err = setUpAuthenticationProject(&cmd.ChartPathOptions, &namespaceConnectionConfig, coreClient, repositoryNamespace)
		if err != nil {
			return nil, fmt.Errorf("error setting up authentication: %v", err)
		}
	}

	chartLocation = url

	cmd.ChartPathOptions.Version = chartInfo.Version
	chartPath, err = locateChart(&cmd.ChartPathOptions, cmd.GetRegistryClient(), chartLocation)
	if err != nil {
		return nil, fmt.Errorf("error locating chart: %w", err)
	}
	defer func() {
		if filesCleanup == false {
			return
		}
		for _, f := range tlsFiles {
			os.Remove(f.Name())
		}
	}()
	return loadLocatedChart(chartPath)
}

// GetChartFromURL loads a chart from an OCI or direct HTTP(S) URL. basicAuthSecretName names a
// Secret in namespace with username and password keys when the registry requires authentication.
func GetChartFromURL(url string, conf *action.Configuration, namespace string, client dynamic.Interface, coreClient corev1client.CoreV1Interface, filesCleanup bool, basicAuthSecretName string) (*chart.Chart, error) {

	if !IsChartURLWellFormed(url) {
		return nil, fmt.Errorf("invalid chart URL: %s, must be oci:// URL or http(s)://*.tgz", url)
	}
	if err := validateChartURL(url); err != nil {
		return nil, err
	}
	cmd := action.NewInstall(conf)
	cmd.Namespace = namespace
	if basicAuthSecretName != "" {
		userCredentials, err := GetUserCredentials(coreClient, namespace, basicAuthSecretName)
		if err != nil {
			return nil, err
		}
		if _, err := applyBasicAuthFromUserCredentials(&cmd.ChartPathOptions, cmd, userCredentials); err != nil {
			return nil, err
		}
	}
	chartLocation, err := locateChart(&cmd.ChartPathOptions, cmd.GetRegistryClient(), url)
	if err != nil {
		return nil, fmt.Errorf("error getting chart from URL: %w", err)
	}
	return loadLocatedChart(chartLocation)
}
