package chartproxy

import (
	"encoding/json"
	"slices"
	"sort"
	"sync"

	"github.com/Masterminds/semver/v3"
	chartutil "helm.sh/helm/v4/pkg/chart/v2/util"
	repo "helm.sh/helm/v4/pkg/repo/v1"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	v1 "k8s.io/client-go/kubernetes/typed/core/v1"
	"k8s.io/client-go/rest"
	"k8s.io/klog/v2"

	"github.com/openshift/console/pkg/version"
)

type proxy struct {
	config         *rest.Config
	dynamicClient  dynamic.Interface
	coreV1Client   v1.CoreV1Interface
	helmRepoGetter HelmRepoGetter
	kubeVersion    string
}

type Proxy interface {
	IndexFile(onlyCompatible bool, namespace string, indexSchemes []string, repoName string) (*repo.IndexFile, error)
}

type RestConfigProvider func() (*rest.Config, error)

type ProxyOption func(p *proxy) error

func dynamicKubeClientProvider(p *proxy) error {
	client, err := dynamic.NewForConfig(p.config)
	if err != nil {
		return err
	}
	p.dynamicClient = client
	return nil
}

func coreClientProvider(p *proxy) error {
	client, err := kubernetes.NewForConfig(p.config)
	if err != nil {
		return err
	}
	p.coreV1Client = client.CoreV1()
	return nil
}

var defaultOptions = []ProxyOption{dynamicKubeClientProvider, coreClientProvider}

func New(k8sConfig RestConfigProvider, kubeVersionGetter version.KubeVersionGetter, opts ...ProxyOption) (Proxy, error) {
	config, err := k8sConfig()

	if err != nil {
		return nil, err
	}

	p := &proxy{
		config:      config,
		kubeVersion: kubeVersionGetter.GetKubeVersion(),
	}

	if len(opts) == 0 {
		opts = defaultOptions
	}

	for _, opt := range opts {
		opt(p)
	}
	p.helmRepoGetter = NewRepoGetter(p.dynamicClient, p.coreV1Client)
	return p, nil
}

type indexRepoResult struct {
	repo    *helmRepo
	idxFile *repo.IndexFile
	err     error
}

func (p *proxy) IndexFile(onlyCompatible bool, namespace string, indexSchemes []string, repoName string) (*repo.IndexFile, error) {
	helmRepos, configErrors, err := p.helmRepoGetter.List(namespace)
	if err != nil {
		return nil, err
	}
	annotations := make(map[string]string)
	invalidRepos := slices.Clone(configErrors)
	indexFile := repo.NewIndexFile()
	var delKeys []string = make([]string, 0, 20)

	var toFetch []*helmRepo
	for _, helmRepo := range helmRepos {
		if helmRepo.URL == nil || (len(indexSchemes) > 0 && !slices.Contains(indexSchemes, helmRepo.URL.Scheme)) {
			continue
		}
		if repoName != "" && helmRepo.Name != repoName {
			continue
		}
		if helmRepo.Disabled {
			continue
		}
		toFetch = append(toFetch, helmRepo)
	}

	// Scoped ?repo= fetches need the full OCI tag list for the version dropdown;
	// catalog merges use the fast OCI path (one tag page / one version).
	fullVersions := repoName != ""
	results := make([]indexRepoResult, len(toFetch))
	var wg sync.WaitGroup
	for i, hr := range toFetch {
		wg.Add(1)
		go func(i int, hr *helmRepo) {
			defer wg.Done()
			idxFile, err := hr.IndexFile(fullVersions)
			results[i] = indexRepoResult{repo: hr, idxFile: idxFile, err: err}
		}(i, hr)
	}
	wg.Wait()

	for _, result := range results {
		hr := result.repo
		if result.err != nil {
			invalidRepos = append(invalidRepos, InvalidRepo{Name: hr.Name, Error: result.err.Error()})
			klog.Errorf("Error retrieving index file for %v: %v", hr, result.err)
			continue
		}
		idxFile := result.idxFile
		overwrites := hr.OverwrittenRepoName()

		for key, entries := range idxFile.Entries {
			for i := len(entries) - 1; i >= 0; i-- {
				if entries[i] == nil || entries[i].Metadata == nil {
					klog.Warningf("Helm chart %v from repository %v has an invalid entry at index %v", key, hr.Name, i)
					entries = append(entries[:i], entries[i+1:]...)
					continue
				}
				if entries[i].Type == "library" {
					entries = append(entries[:i], entries[i+1:]...)
					continue
				}
				if onlyCompatible && entries[i].Metadata.KubeVersion != "" && p.kubeVersion != "" {
					if !chartutil.IsCompatibleRange(entries[i].Metadata.KubeVersion, p.kubeVersion) {
						entries = append(entries[:i], entries[i+1:]...)
					}
				}
			}
			if len(entries) > 0 {
				if overwrites != "" {
					// Adding potential duplicates to the list
					delKeys = append(delKeys, entries[0].Name+"--"+overwrites)
				}

				if hr.URL != nil && hr.URL.Scheme == "oci" {
					// OCI tag listing is unordered; greatest version first.
					sort.SliceStable(entries, func(i, j int) bool {
						vi, erri := semver.NewVersion(entries[i].Version)
						vj, errj := semver.NewVersion(entries[j].Version)
						switch {
						case erri != nil && errj != nil:
							return entries[i].Version > entries[j].Version
						case erri != nil:
							return false
						case errj != nil:
							return true
						default:
							return vi.GreaterThan(vj)
						}
					})
				} else {
					sort.Slice(entries, func(i, j int) bool {
						return entries[i].Version < entries[j].Version
					})
				}

				indexFile.Entries[key+"--"+hr.Name] = entries
			}
		}
	}
	if len(invalidRepos) > 0 {
		data, err := json.Marshal(invalidRepos)
		if err != nil {
			klog.Errorf("Error marshalling invalid repos annotation: %v", err)
		} else {
			annotations[warning] = string(data)
			indexFile.Annotations = annotations
		}
	}

	for _, delKey := range delKeys {
		// If duplicate is found in entries it will delete it, if not found it is a noop
		delete(indexFile.Entries, delKey)
	}
	return indexFile, nil
}
