import { useState, useMemo, useEffect, useRef } from 'react';
import { AlertVariant } from '@patternfly/react-core';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { ExtensionHook, CatalogItem, WatchK8sResults } from '@console/dynamic-plugin-sdk';
import { useK8sWatchResources } from '@console/internal/components/utils/k8s-watch-hook';
import type { K8sResourceKind } from '@console/internal/module/k8s';
import { referenceForModel } from '@console/internal/module/k8s';
import { useToast } from '@console/shared/src/components/toast/useToast';
import type { APIError } from '@console/shared/src/types/resource';
import { coFetch } from '@console/shared/src/utils/console-fetch';
import { safeYAMLToJS } from '@console/shared/src/utils/yaml';
import { HelmChartRepositoryModel, ProjectHelmChartRepositoryModel } from '../../models/helm';
import type { HelmChartEntries } from '../../types/helm-types';
import { normalizeHelmCharts } from '../utils/catalog-utils';

type WatchResource = {
  [key: string]: K8sResourceKind[];
};

type HelmIndexResponse = {
  entries: HelmChartEntries;
  annotations?: Record<string, string>;
};

type ToastApi = ReturnType<typeof useToast>;

const buildIndexUrl = (namespace: string | undefined, indexSchemes?: string) => {
  const params = new URLSearchParams();
  if (namespace) {
    params.set('namespace', namespace);
  }
  if (indexSchemes) {
    params.set('indexSchemes', indexSchemes);
  }
  const qs = params.toString();
  return qs ? `/api/helm/charts/index.yaml?${qs}` : '/api/helm/charts/index.yaml';
};

const fetchHelmIndex = async (url: string): Promise<HelmIndexResponse> => {
  const res = await coFetch(url);
  const yaml = await res.text();
  return safeYAMLToJS<HelmIndexResponse>(yaml, { swallowExceptions: false });
};

const showRepoWarnings = (
  warningData: string | undefined,
  shownWarningRef: { current: string | undefined },
  toast: ToastApi,
  t: TFunction,
) => {
  const sessionKey = 'helm-repo-warning-shown';
  if (
    !warningData ||
    warningData === shownWarningRef.current ||
    warningData === sessionStorage.getItem(sessionKey)
  ) {
    return;
  }
  shownWarningRef.current = warningData;
  try {
    sessionStorage.setItem(sessionKey, warningData);
  } catch {
    // sessionStorage may be unavailable
  }
  try {
    const repos: { name: string; error: string }[] = JSON.parse(warningData);
    const repoList = repos.map((r) => `${r.name}: ${r.error}`).join(', ');
    toast.addToast({
      variant: AlertVariant.danger,
      title: t('Helm chart repository error'),
      content: t('The following repositories are unreachable: {{repoList}}', {
        repoList,
      }),
      dismissible: true,
      timeout: false,
    });
  } catch {
    // ignore malformed annotation
  }
};

const useHelmCharts: ExtensionHook<CatalogItem[]> = ({
  namespace,
}): [CatalogItem[], boolean, any] => {
  const { t } = useTranslation('helm-plugin');
  const toast = useToast();
  const [helmCharts, setHelmCharts] = useState<HelmChartEntries>();
  const [loadedError, setLoadedError] = useState<APIError>();
  const shownWarningRef = useRef<string>(undefined);

  const resourceSelector = useMemo(
    () => ({
      hcrs: {
        isList: true,
        kind: referenceForModel(HelmChartRepositoryModel),
      },
      phcrs: {
        isList: true,
        kind: referenceForModel(ProjectHelmChartRepositoryModel),
        namespace,
      },
    }),
    [namespace],
  );

  const chartRepositories: WatchK8sResults<WatchResource> =
    useK8sWatchResources<WatchResource>(resourceSelector);

  const chartRepositoriesLoaded =
    Object.keys(chartRepositories).length > 0 &&
    Object.values(chartRepositories).some((value) => value.loaded || !!value.loadError);

  useEffect(() => {
    let mounted = true;

    const loadCharts = async () => {
      // HTTP first so Create → Helm release / catalog is usable quickly.
      // OCI tag listing stays on a second request (and version dropdown uses ?repo=).
      const httpPromise = fetchHelmIndex(buildIndexUrl(namespace, 'http,https'));
      const ociPromise = fetchHelmIndex(buildIndexUrl(namespace, 'oci'));

      try {
        const httpIndex = await httpPromise;
        if (!mounted) {
          return;
        }
        setHelmCharts(httpIndex.entries ?? {});
        setLoadedError(undefined);
        showRepoWarnings(httpIndex.annotations?.['console-warning'], shownWarningRef, toast, t);
      } catch (err) {
        if (mounted) {
          setHelmCharts({});
          setLoadedError(err as APIError);
        }
        return;
      }

      try {
        const ociIndex = await ociPromise;
        if (!mounted) {
          return;
        }
        setHelmCharts((prev) => ({ ...(prev ?? {}), ...(ociIndex.entries ?? {}) }));
        showRepoWarnings(ociIndex.annotations?.['console-warning'], shownWarningRef, toast, t);
      } catch {
        // Keep HTTP charts if the OCI wave fails.
      }
    };

    loadCharts();
    return () => {
      mounted = false;
    };
  }, [namespace, toast, t]);

  const normalizedHelmCharts: CatalogItem[] = useMemo(
    () =>
      normalizeHelmCharts(
        helmCharts,
        [...(chartRepositories?.hcrs?.data ?? []), ...(chartRepositories?.phcrs?.data ?? [])],
        namespace,
        t,
      ),
    [chartRepositories, helmCharts, namespace, t],
  );

  const loaded = !!helmCharts && chartRepositoriesLoaded;

  return [normalizedHelmCharts, loaded, loadedError];
};

export default useHelmCharts;
