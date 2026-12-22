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
  getChartIndexEntry,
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
    values: { chartRepoName, yamlData, formData, appVersion, editorType },
    setFieldTouched,
  } = useFormikContext<FormikValues>();
  const [helmChartVersions, setHelmChartVersions] = useState({});
  const [helmChartEntries, setHelmChartEntries] = useState<HelmChartMetaData[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(true);
  // Baseline values captured when the form mounts, used to detect whether
  // the user modified the YAML or form data before changing the chart version.
  const [initialYamlData, setInitialYamlData] = useState<string>(yamlData);
  const [initialFormData, setInitialFormData] = useState<object>(formData);
  const [helmChartRepos, setHelmChartRepos] = useState<HelmChartEntries>({});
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

  useEffect(() => {
    let ignore = false;

    const fetchChartVersions = async () => {
      setVersionsLoading(true);
      let json: { entries: HelmChartEntries };

      try {
        const response = await coFetch(`/api/helm/charts/index.yaml?namespace=${namespace}`);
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
        if (!chartIndexEntry) {
          setFieldValue(
            'chartIndexEntry',
            getChartIndexEntry(json?.entries, chartName, chartEntries[0]?.repoName),
          );
        }
        setHelmChartRepos(json?.entries);
        setHelmChartEntries(chartEntries);
        setHelmChartVersions(getChartVersions(chartEntries, t));
      } catch {
        if (ignore) return;
        setHelmChartRepos({});
        setHelmChartEntries([]);
        setHelmChartVersions({});
      } finally {
        if (!ignore) {
          setVersionsLoading(false);
        }
      }
    };
    fetchChartVersions();
    return () => {
      ignore = true;
    };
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
  ]);

  const onChartVersionChange = (value: string) => {
    const [version, repoName] = value.split('--');
    const chartURL = getChartURL(helmChartEntries, version, repoName);
    const chartRepoIndex = getChartIndexEntry(helmChartRepos, chartName, repoName);

    setFieldValue('chartVersion', value);
    setFieldValue('chartURL', chartURL);
    coFetchJSON(
      `/api/helm/chart?url=${encodeURIComponent(
        chartURL,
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
        console.error(`Could not fetch helm chart with chart URL ${chartURL}:`, err);
      });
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

  const title = versionsLoading
    ? t('Loading versions')
    : _.isEmpty(helmChartVersions) && !chartVersion
      ? t('No versions available')
      : helmChartVersions[`${chartVersion}`] ||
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
