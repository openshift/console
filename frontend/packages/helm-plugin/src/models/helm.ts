import type { K8sKind, K8sModel } from '@console/internal/module/k8s';

export const HelmChartRepositoryModel: K8sKind = {
  apiGroup: 'helm.openshift.io',
  apiVersion: 'v1beta1',
  kind: 'HelmChartRepository',
  id: 'helmchartrepository',
  plural: 'helmchartrepositories',
  label: 'Helm chart repository',
  labelPlural: 'Helm chart repositories',
  abbr: 'HCR',
  namespaced: false,
  crd: true,
};

export const ProjectHelmChartRepositoryModel: K8sModel = {
  apiGroup: 'helm.openshift.io',
  apiVersion: 'v1beta1',
  kind: 'ProjectHelmChartRepository',
  id: 'projecthelmchartrepository',
  plural: 'projecthelmchartrepositories',
  label: 'Project Helm chart repository',
  labelPlural: 'Project Helm chart repositories',
  abbr: 'PHCR',
  namespaced: true,
  crd: true,
};
