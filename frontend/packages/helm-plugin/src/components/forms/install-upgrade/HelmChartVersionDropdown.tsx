import type { FC } from 'react';
import { useState, useEffect } from 'react';
import { GridItem } from '@patternfly/react-core';
import { RhUiInformationFillIcon } from '@patternfly/react-icons';
import type { FormikValues } from 'formik';
import { useFormikContext } from 'formik';
import * as _ from 'lodash';
import { Trans, useTranslation } from 'react-i18next';
import type { WatchK8sResource } from '@console/dynamic-plugin-sdk';
import type { ModalCallback } from '@console/internal/components/modals/types';
import { useK8sWatchResource } from '@console/internal/components/utils/k8s-watch-hook';
import type { K8sResourceKind } from '@console/internal/module/k8s';
import { referenceForModel } from '@console/internal/module/k8s';
import { DropdownField } from '@console/shared/src/components/formik-fields/DropdownField';
import { EditorType } from '@console/shared/src/components/synced-editor/editor-toggle';
import { useWarningModal } from '@console/shared/src/hooks/useWarningModal';
import { coFetchJSON, coFetch } from '@console/shared/src/utils/console-fetch';
import { safeJSToYAML, safeYAMLToJS } from '@console/shared/src/utils/yaml';
import { HelmChartRepositoryModel } from '../../../models/helm';
import type { HelmChartMetaData, HelmChart, HelmChartEntries } from '../../../types/helm-types';
import { HelmActionType } from '../../../types/helm-types';
import {
  getChartURL,
  getChartVersions,
  getChartReadme,
  concatVersions,
  getChartEntriesByName,
  getChartRepositoryTitle,
  mergeHelmValuesOnChartVersionChange,
} from '../../../utils/helm-utils';

type HelmChartVersionDropdownProps = {
  chartVersion: string;
  chartName: string;
  helmAction: string;
  onVersionChange: (chart: HelmChart) => void;
  namespace: string;
  chartIndexEntry: string;
  annotatedName?: string;
  providerName?: string;
};

const repoNameFromIndexEntry = (indexEntry?: string): string => {
  if (!indexEntry) {
    return '';
  }
  const sep = indexEntry.lastIndexOf('--');
  return sep > 0 ? indexEntry.slice(sep + 2) : '';
};

// Strip OCI tag/digest so catalog-fast URLs can match an installed release tag.
const ociChartRef = (url?: string): string => {
  if (!url?.startsWith('oci://')) {
    return '';
  }
  const lastSlash = url.lastIndexOf('/');
  const lastColon = url.lastIndexOf(':');
  if (lastColon > lastSlash) {
    return url.slice(0, lastColon);
  }
  const digestAt = url.indexOf('@', lastSlash);
  return digestAt > lastSlash ? url.slice(0, digestAt) : url;
};

const chartURLMatchesEntry = (chartURL: string, entryURL?: string): boolean => {
  if (!entryURL) {
    return false;
  }
  if (entryURL === chartURL) {
    return true;
  }
  const releaseRef = ociChartRef(chartURL);
  const entryRef = ociChartRef(entryURL);
  return !!releaseRef && releaseRef === entryRef;
};

const findVersionDropdownKey = (
  versions: Record<string, string>,
  chartVersionValue: string,
): string | undefined => {
  const keys = Object.keys(versions);
  if (!chartVersionValue) {
    return keys[0];
  }
  if (versions[chartVersionValue]) {
    return chartVersionValue;
  }
  const versionOnly = chartVersionValue.split('--')[0];
  return (
    keys.find((key) => key === versionOnly) ||
    keys.find((key) => key.startsWith(`${versionOnly}--`)) ||
    keys.find((key) => key.split('--')[0] === versionOnly)
  );
};

const HelmChartVersionDropdown: FC<HelmChartVersionDropdownProps> = ({
  chartVersion,
  chartName,
  helmAction,
  onVersionChange,
  namespace,
  chartIndexEntry,
  annotatedName,
  providerName,
}) => {
  const { t } = useTranslation('helm-plugin');
  const {
    setFieldValue,
    values: { chartRepoName, chartURL, isURLInstall, yamlData, formData, appVersion, editorType },
    setFieldTouched,
  } = useFormikContext<FormikValues>();
  const [helmChartVersions, setHelmChartVersions] = useState({});
  const [helmChartEntries, setHelmChartEntries] = useState<HelmChartMetaData[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(true);
  // Baseline values captured when the form mounts, used to detect whether
  // the user modified the YAML or form data before changing the chart version.
  const [initialYamlData, setInitialYamlData] = useState<string>(yamlData);
  const [initialFormData, setInitialFormData] = useState<object>(formData);
  const resourceSelector: WatchK8sResource = {
    isList: true,
    kind: referenceForModel(HelmChartRepositoryModel),
  };
  const [chartRepositories] = useK8sWatchResource<K8sResourceKind[]>(resourceSelector);

  const warningModalLauncher = useWarningModal({
    title: t('Change chart version?'),
  });

  const warnOnChartVersionChange = (
    onAccept: ModalCallback,
    currentVersion: string,
    newVersion: string,
  ) => {
    const message = (
      <>
        <p>
          <Trans t={t} ns="helm-plugin">
            Are you sure you want to change the chart version from{' '}
            <strong>{{ currentVersion }}</strong> to <strong>{{ newVersion }}</strong>?{' '}
          </Trans>
        </p>
        <p>
          <RhUiInformationFillIcon color="var(--pf-t--global--icon--color--status--info--default)" />{' '}
          <Trans t={t} ns="helm-plugin">
            The new chart&apos;s defaults merge with values from your current release. Review the
            YAML or form before upgrading.
          </Trans>
        </p>
      </>
    );

    warningModalLauncher({
      children: message,
      confirmButtonLabel: t('Proceed'),
      cancelButtonLabel: t('Cancel'),
      onConfirm: () => {
        onAccept();
        return Promise.resolve();
      },
      onClose: () => {
        setFieldValue('chartVersion', currentVersion);
        setFieldTouched('chartVersion', false);
      },
      ouiaId: 'HelmChangeChartVersionConfirmation',
    });
  };

  const loadChartForVersionKey = (value: string, entries: HelmChartMetaData[]) => {
    const [version, repoName] = value.split('--');
    const nextChartURL = getChartURL(entries, version, repoName);
    const entry = entries.find((e) => e.version === version && e.repoName === repoName);
    const chartRepoIndex = entry?.indexEntry;
    if (!chartRepoIndex || !nextChartURL) {
      console.error(
        'Could not fetch helm chart with chart URL or index entry',
        nextChartURL,
        chartRepoIndex,
      );
      return;
    }
    setFieldValue('chartVersion', value);
    setFieldValue('chartURL', nextChartURL);
    setFieldValue('chartIndexEntry', chartRepoIndex);
    coFetchJSON(
      `/api/helm/chart?url=${encodeURIComponent(
        nextChartURL,
      )}&namespace=${namespace}&indexEntry=${encodeURIComponent(chartRepoIndex)}`,
    )
      .then((res: HelmChart) => {
        onVersionChange(res);

        const chartReadme = getChartReadme(res);
        const valuesJSON = res?.values;
        const valuesSchema = res?.schema && JSON.parse(atob(res?.schema));
        const nextEditorType = valuesSchema ? EditorType.Form : EditorType.YAML;
        const mergedValues = mergeHelmValuesOnChartVersionChange(
          valuesJSON as Record<string, unknown> | undefined,
          yamlData as string,
          formData,
          editorType as EditorType,
        );
        const mergedYaml = safeJSToYAML(mergedValues);
        setFieldValue('editorType', nextEditorType);
        setFieldValue('formSchema', valuesSchema);
        setFieldValue('yamlData', mergedYaml);
        setFieldValue('formData', mergedValues);
        setFieldValue('chartReadme', chartReadme);
        setInitialYamlData(mergedYaml);
        setInitialFormData(mergedValues);
      })
      .catch((err) => {
        console.error(`Could not fetch helm chart with chart URL ${nextChartURL}:`, err);
      });
  };

  useEffect(() => {
    let ignore = false;

    const fetchChartVersions = async () => {
      // URL installs are not tied to a chart repository — show the installed
      // version as a disabled field (no index fetch / no version switching).
      if (isURLInstall) {
        setHelmChartEntries([]);
        setHelmChartVersions({});
        setVersionsLoading(false);
        return;
      }

      setVersionsLoading(true);
      let awaitingRepoRefetch = false;
      let json: { entries: HelmChartEntries };

      try {
        const params = new URLSearchParams();
        if (namespace) {
          params.set('namespace', namespace);
        }
        if (chartRepoName) {
          params.set('repo', chartRepoName);
        }
        const response = await coFetch(`/api/helm/charts/index.yaml?${params.toString()}`);
        const yaml = await response.text();
        if (ignore) return;
        json = safeYAMLToJS<{ entries: HelmChartEntries }>(yaml, { swallowExceptions: false });
        const chartEntries = getChartEntriesByName(
          json?.entries,
          chartName,
          chartRepoName,
          chartRepositories,
          annotatedName,
          providerName,
        );

        // Upgrade omits chartRepoName. Bind a repo when chart_url matches an index entry
        // (exact or same OCI ref without tag — catalog-fast often has a different tag),
        // otherwise fall back to the first name match.
        if (!chartRepoName && chartEntries.length > 0) {
          const preferredEntry =
            (chartURL &&
              chartEntries.find((entry) => chartURLMatchesEntry(chartURL, entry.urls?.[0]))) ||
            chartEntries[0];
          const rawRepo = repoNameFromIndexEntry(preferredEntry?.indexEntry);
          if (rawRepo) {
            awaitingRepoRefetch = true;
            setFieldValue('chartRepoName', rawRepo);
            if (!chartIndexEntry && preferredEntry?.indexEntry) {
              setFieldValue('chartIndexEntry', preferredEntry.indexEntry);
            }
            return;
          }
        }

        if (!chartIndexEntry) {
          setFieldValue('chartIndexEntry', chartEntries[0]?.indexEntry);
        }
        const versions = getChartVersions(chartEntries, t);
        setHelmChartEntries(chartEntries);
        setHelmChartVersions(versions);

        const matchedKey = findVersionDropdownKey(versions, chartVersion);
        if (matchedKey) {
          if (matchedKey !== chartVersion) {
            setFieldValue('chartVersion', matchedKey);
          }
        } else if (helmAction === HelmActionType.Create && Object.keys(versions).length > 0) {
          // Catalog-fast OCI version can fall outside the full top-N list; use newest.
          loadChartForVersionKey(Object.keys(versions)[0], chartEntries);
        }
      } catch {
        if (ignore) return;
        setHelmChartEntries([]);
        setHelmChartVersions({});
      } finally {
        if (!ignore && !awaitingRepoRefetch) {
          setVersionsLoading(false);
        }
      }
    };
    fetchChartVersions();
    return () => {
      ignore = true;
    };
    // chartVersion / chartURL / loadChartForVersionKey omitted: syncing selection
    // or loading a chart must not re-fetch the index.
    // eslint-disable-next-line react-hooks-js/exhaustive-deps
  }, [
    chartName,
    chartRepoName,
    chartRepositories,
    t,
    namespace,
    chartIndexEntry,
    setFieldValue,
    annotatedName,
    providerName,
    helmAction,
    isURLInstall,
  ]);

  const onChartVersionChange = (value: string) => {
    loadChartForVersionKey(value, helmChartEntries);
  };

  const handleChartVersionChange = (val: string) => {
    if (val !== chartVersion) {
      const isDirty =
        !_.isEqual(initialYamlData, yamlData) || !_.isEqual(initialFormData, formData);
      if (isDirty) {
        warnOnChartVersionChange(() => onChartVersionChange(val), chartVersion, val);
      } else {
        onChartVersionChange(val);
      }
    }
  };

  const isDisabled =
    versionsLoading ||
    _.isEmpty(helmChartVersions) ||
    (_.keys(helmChartVersions).length === 1 && !!chartVersion);

  const helpText = helmAction === HelmActionType.Upgrade && t('Select the version to upgrade to.');

  const matchedTitleKey = findVersionDropdownKey(helmChartVersions, chartVersion);
  const title = versionsLoading
    ? t('Loading versions ...')
    : _.isEmpty(helmChartVersions) && !chartVersion
      ? t('No versions available')
      : (matchedTitleKey && helmChartVersions[matchedTitleKey]) ||
        concatVersions(
          chartVersion,
          appVersion,
          t,
          getChartRepositoryTitle(chartRepositories, chartRepoName),
        );

  return (
    <GridItem span={6}>
      <DropdownField
        name="chartVersion"
        label={t('Chart version')}
        items={helmChartVersions}
        helpText={!isDisabled ? helpText : ''}
        disabled={isDisabled}
        title={title}
        onChange={handleChartVersionChange}
        required
        fullWidth
      />
    </GridItem>
  );
};

export default HelmChartVersionDropdown;
