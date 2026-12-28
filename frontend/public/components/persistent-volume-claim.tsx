import type { FC } from 'react';
import { useMemo, useCallback, Suspense, useState } from 'react';
import { ChartDonut } from '@patternfly/react-charts/victory';
import {
  Alert,
  AlertActionCloseButton,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Grid,
  GridItem,
} from '@patternfly/react-core';
import { DataViewCheckboxFilter } from '@patternfly/react-data-view';
import type { DataViewFilterOption } from '@patternfly/react-data-view/dist/esm/DataViewFilters';
import type { TFunction } from 'i18next';
import i18next from 'i18next';
import * as _ from 'lodash';
import { useTranslation } from 'react-i18next';
import {
  actionsCellProps,
  getNameCellProps,
  initialFiltersDefault,
  ConsoleDataView,
  nameCellProps,
} from '@console/app/src/components/data-view/ConsoleDataView';
import type {
  ConsoleDataViewColumn,
  ResourceFilters,
  GetDataViewRows,
} from '@console/app/src/components/data-view/types';
import { useColumnWidthSettings } from '@console/app/src/components/data-view/useResizableColumnProps';
import { useResolvedExtensions } from '@console/dynamic-plugin-sdk';
import type { PVCStatus, PVCAlert } from '@console/dynamic-plugin-sdk/src/extensions/pvc';
import {
  isPVCAlert,
  isPVCCreateProp,
  isPVCStatus,
} from '@console/dynamic-plugin-sdk/src/extensions/pvc';
import type { PVCMetrics } from '@console/internal/actions/ui';
import { setPVCMetrics } from '@console/internal/actions/ui';
import { PersistentVolumeClaimModel, VolumeAttributesClassModel } from '@console/internal/models';
import type { PersistentVolumeClaimKind } from '@console/internal/module/k8s';
import { referenceFor } from '@console/internal/module/k8s';
import { useExtensions } from '@console/plugin-sdk/src/api/useExtensions';
import { ActionServiceProvider } from '@console/shared/src/components/actions/ActionServiceProvider';
import { LazyActionMenu } from '@console/shared/src/components/actions/LazyActionMenu';
import { ActionMenu } from '@console/shared/src/components/actions/menu/ActionMenu';
import { ActionMenuVariant } from '@console/shared/src/components/actions/types';
import PaneBody from '@console/shared/src/components/layout/PaneBody';
import { LoadingBox } from '@console/shared/src/components/loading/LoadingBox';
import { Status } from '@console/shared/src/components/status/Status';
import { FLAGS } from '@console/shared/src/constants/common';
import { DASH } from '@console/shared/src/constants/ui';
import { useConsoleDispatch } from '@console/shared/src/hooks/useConsoleDispatch';
import { useConsoleSelector } from '@console/shared/src/hooks/useConsoleSelector';
import { useFlag } from '@console/shared/src/hooks/useFlag';
import { getNamespace, getName } from '@console/shared/src/selectors/common';
import { getRequestedPVCSize } from '@console/shared/src/selectors/storage';
import { calculateRadius } from '@console/shared/src/utils/pod-utils';
import { Conditions } from './conditions';
import { ResourceEventStream } from './events';
import type { DetailsPageProps } from './factory/details';
import { DetailsPage } from './factory/details';
import { ListPage } from './factory/list-page';
import { PrometheusEndpoint } from './graphs/helpers';
import { usePrometheusPoll } from './graphs/prometheus-poll-hook';
import { ResourceSummary } from './utils/details-page';
import { SectionHeading } from './utils/headings';
import { navFactory } from './utils/horizontal-nav';
import { ResourceLink } from './utils/resource-link';
import { Selector } from './utils/selector';
import { humanizeBinaryBytes, convertToBaseValue } from './utils/units';

const { kind } = PersistentVolumeClaimModel;

const tableColumnInfo = [
  { id: 'name' },
  { id: 'namespace' },
  { id: 'status' },
  { id: 'persistentVolume' },
  { id: 'totalCapacity' },
  { id: 'usedCapacity' },
  { id: 'storageClass' },
  { id: '' },
];

/**
 * Determines the VAC (VolumeAttributesClass) modification state for a PVC
 * @param pvc - The PersistentVolumeClaim resource
 * @returns Object containing error condition and pending state
 */
const getVACAlertState = (pvc: PersistentVolumeClaimKind) => {
  const volumeAttributesClassName = pvc?.spec?.volumeAttributesClassName;
  const currentVolumeAttributesClassName = pvc?.status?.currentVolumeAttributesClassName;
  const conditions = pvc?.status?.conditions;

  // Check for explicit ModifyVolumeError condition
  const hasVacErrorCondition = conditions?.some(
    (condition) => condition.type === 'ModifyVolumeError' && condition.status === 'True',
  );

  // Determine if modification is pending
  const isVacPending =
    !hasVacErrorCondition &&
    volumeAttributesClassName &&
    volumeAttributesClassName !== currentVolumeAttributesClassName;

  return { hasVacErrorCondition, isVacPending };
};

export const PVCStatusComponent: FC<PVCStatusProps> = ({ pvc }) => {
  const { t } = useTranslation('public');
  const [pvcStatusExtensions, resolved] = useResolvedExtensions<PVCStatus>(isPVCStatus);

  if (resolved && pvcStatusExtensions.length > 0) {
    const sortedByPriority = pvcStatusExtensions.sort(
      (a, b) => b.properties.priority - a.properties.priority,
    );

    const priorityStatus = sortedByPriority.find((status) => status.properties.predicate(pvc));
    const PriorityStatusComponent = priorityStatus?.properties?.status;

    return PriorityStatusComponent ? (
      <PriorityStatusComponent pvc={pvc} />
    ) : (
      <Status status={pvc.metadata.deletionTimestamp ? t('Terminating') : pvc.status.phase} />
    );
  }

  return <Status status={pvc.metadata.deletionTimestamp ? t('Terminating') : pvc.status.phase} />;
};

const getDataViewRowsCreator: (
  t: TFunction,
  pvcMetrics: PVCMetrics,
) => GetDataViewRows<PersistentVolumeClaimKind> = (t, pvcMetrics) => (data, columns) =>
  data.map(({ obj }) => {
    const metrics = pvcMetrics?.usedCapacity?.[getNamespace(obj)]?.[getName(obj)];
    const [name, namespace] = [getName(obj), getNamespace(obj)];
    const totalCapacityMetric = convertToBaseValue(obj.status?.capacity?.storage);
    const totalCapcityHumanized = humanizeBinaryBytes(totalCapacityMetric);
    const usedCapacity = humanizeBinaryBytes(metrics);
    const context = { [referenceFor(obj)]: obj };

    const rowCells = {
      [tableColumnInfo[0].id]: {
        cell: <ResourceLink kind={kind} name={name} namespace={namespace} title={name} />,
        props: getNameCellProps(name),
      },
      [tableColumnInfo[1].id]: {
        cell: <ResourceLink kind="Namespace" name={namespace} title={namespace} />,
      },
      [tableColumnInfo[2].id]: {
        cell: <PVCStatusComponent pvc={obj} />,
      },
      [tableColumnInfo[3].id]: {
        cell: obj.spec?.volumeName ? (
          <ResourceLink
            kind="PersistentVolume"
            name={obj.spec.volumeName}
            title={obj.spec.volumeName}
          />
        ) : (
          <div className="pf-v6-u-text-color-subtle">{t('No PersistentVolume')}</div>
        ),
      },
      [tableColumnInfo[4].id]: {
        cell: totalCapacityMetric ? totalCapcityHumanized.string : DASH,
      },
      [tableColumnInfo[5].id]: {
        cell: metrics ? usedCapacity.string : DASH,
      },
      [tableColumnInfo[6].id]: {
        cell: obj.spec?.storageClassName ? (
          <ResourceLink
            kind="StorageClass"
            name={obj.spec.storageClassName}
            title={obj.spec.storageClassName}
          />
        ) : (
          DASH
        ),
      },
      [tableColumnInfo[7].id]: {
        cell: <LazyActionMenu context={context} />,
        props: actionsCellProps,
      },
    };

    return columns.map(({ id }) => {
      const cell = rowCells[id]?.cell || DASH;
      const props = rowCells[id]?.props || undefined;
      return {
        id,
        props,
        cell,
      };
    });
  });

const usePersistentVolumeClaimColumns = (): {
  columns: ConsoleDataViewColumn<PersistentVolumeClaimKind>[];
  resetAllColumnWidths: () => void;
} => {
  const { t } = useTranslation('public');
  const { getResizableProps, resetAllColumnWidths } = useColumnWidthSettings(
    PersistentVolumeClaimModel,
  );

  const columns: ConsoleDataViewColumn<PersistentVolumeClaimKind>[] = useMemo(
    () => [
      {
        title: t('Name'),
        sort: 'metadata.name',
        id: tableColumnInfo[0].id,
        resizableProps: getResizableProps(tableColumnInfo[0].id),
        props: { ...nameCellProps, modifier: 'nowrap' as const },
      },
      {
        title: t('Namespace'),
        sort: 'metadata.namespace',
        id: tableColumnInfo[1].id,
        resizableProps: getResizableProps(tableColumnInfo[1].id),
        props: { modifier: 'nowrap' as const },
      },
      {
        title: t('Status'),
        sort: 'status.phase',
        id: tableColumnInfo[2].id,
        resizableProps: getResizableProps(tableColumnInfo[2].id),
        props: { modifier: 'nowrap' as const },
      },
      {
        title: t('PersistentVolume'),
        sort: 'spec.volumeName',
        id: tableColumnInfo[3].id,
        resizableProps: getResizableProps(tableColumnInfo[3].id),
        props: { modifier: 'nowrap' as const },
      },
      {
        title: t('Capacity'),
        sort: 'pvcStorage',
        id: tableColumnInfo[4].id,
        resizableProps: getResizableProps(tableColumnInfo[4].id),
        props: { modifier: 'nowrap' as const },
      },
      {
        title: t('Used'),
        sort: 'pvcUsed',
        id: tableColumnInfo[5].id,
        resizableProps: getResizableProps(tableColumnInfo[5].id),
        props: { modifier: 'nowrap' as const },
      },
      {
        title: t('StorageClass'),
        sort: 'spec.storageClassName',
        id: tableColumnInfo[6].id,
        resizableProps: getResizableProps(tableColumnInfo[6].id),
        props: { modifier: 'nowrap' as const },
      },
      {
        title: '',
        id: tableColumnInfo[7].id,
        props: { ...actionsCellProps },
      },
    ],
    [t, getResizableProps],
  );

  return { columns, resetAllColumnWidths };
};

const PVCDetails: FC<PVCDetailsProps> = ({ obj: pvc }) => {
  const flags = useFlag(FLAGS.CAN_LIST_PV);
  const { t } = useTranslation('public');

  const canListPV = flags[FLAGS.CAN_LIST_PV];
  const isVACSupported = useFlag(FLAGS.VAC_PLATFORM_SUPPORT);
  const name = pvc?.metadata?.name;
  const namespace = pvc?.metadata?.namespace;
  const labelSelector = pvc?.spec?.selector;
  const storageClassName = pvc?.spec?.storageClassName;
  const volumeAttributesClassName = pvc?.spec?.volumeAttributesClassName;
  const currentVolumeAttributesClassName = pvc?.status?.currentVolumeAttributesClassName;
  const volumeName = pvc?.spec?.volumeName;
  const storage = pvc?.status?.capacity?.storage;
  const requestedStorage = getRequestedPVCSize(pvc);
  const accessModes = pvc?.status?.accessModes;
  const volumeMode = pvc?.spec?.volumeMode;
  const conditions = pvc?.status?.conditions;

  // Track which PVC uid the alert was dismissed for — automatically resets when PVC changes
  const [errorAlertDismissedUid, setErrorAlertDismissedUid] = useState<string | undefined>();
  const [infoAlertDismissedUid, setInfoAlertDismissedUid] = useState<string | undefined>();
  const isErrorAlertDismissed =
    !!pvc?.metadata?.uid && errorAlertDismissedUid === pvc?.metadata?.uid;
  const isInfoAlertDismissed = !!pvc?.metadata?.uid && infoAlertDismissedUid === pvc?.metadata?.uid;

  const query =
    name && namespace
      ? `kubelet_volume_stats_used_bytes{persistentvolumeclaim='${name}',namespace='${namespace}'}`
      : '';

  const [response, loadError, loading] = usePrometheusPoll({
    endpoint: PrometheusEndpoint.QUERY,
    namespace,
    query,
  });

  const totalCapacityMetric = convertToBaseValue(storage);
  const totalRequestMetric = convertToBaseValue(requestedStorage);
  const usedMetricsRaw = response?.data?.result?.[0]?.value?.[1];
  const usedMetrics = usedMetricsRaw != null ? Number(usedMetricsRaw) : undefined;
  const availableMetrics =
    usedMetrics != null && Number.isFinite(usedMetrics) ? totalCapacityMetric - usedMetrics : null;
  const totalCapacity = humanizeBinaryBytes(totalCapacityMetric);
  const availableCapacity = humanizeBinaryBytes(availableMetrics, undefined, totalCapacity.unit);
  const usedCapacity = humanizeBinaryBytes(usedMetrics, undefined, totalCapacity.unit);
  const { podStatusInnerRadius: innerRadius, podStatusOuterRadius: radius } = calculateRadius(130);

  const availableCapacityString = `${Number(availableCapacity.value.toFixed(1))} ${
    availableCapacity.unit
  }`;

  const totalCapacityString = `${Number(totalCapacity.value.toFixed(1))} ${totalCapacity.unit}`;

  const donutData =
    usedMetrics != null && Number.isFinite(usedMetrics)
      ? [
          { x: i18next.t('public~Used'), y: usedCapacity.value },
          { x: i18next.t('public~Available'), y: availableCapacity.value },
        ]
      : [{ x: i18next.t('public~Total'), y: totalCapacity.value }];

  const [pvcAlertExtensions] = useResolvedExtensions<PVCAlert>(isPVCAlert);

  const alertComponents = pvcAlertExtensions?.map(
    ({ properties: { alert: AlertComponent }, uid }) => <AlertComponent key={uid} pvc={pvc} />,
  );

  // Get VAC modification state using helper function
  const { hasVacErrorCondition, isVacPending } = getVACAlertState(pvc);

  return (
    <>
      <PaneBody>
        {alertComponents}
        {isVACSupported && hasVacErrorCondition && !isErrorAlertDismissed && (
          <Alert
            isInline
            variant="danger"
            title={t('VolumeAttributesClass modification failed')}
            className="co-alert co-alert--margin-bottom-sm"
            actionClose={
              <AlertActionCloseButton
                onClose={() => setErrorAlertDismissedUid(pvc?.metadata?.uid)}
              />
            }
            data-test="vac-error-alert"
            data-test-id="vac-error-alert"
          >
            {t(
              'public~VolumeAttributesClass modification failed. Your volume settings could not be updated. Please try again.',
            )}
          </Alert>
        )}
        {isVACSupported && isVacPending && !isInfoAlertDismissed && (
          <Alert
            isInline
            variant="info"
            title={
              volumeAttributesClassName && !currentVolumeAttributesClassName
                ? t('VolumeAttributesClass application pending')
                : t('VolumeAttributesClass modification in progress')
            }
            className="co-alert co-alert--margin-bottom-sm"
            actionClose={
              <AlertActionCloseButton
                onClose={() => setInfoAlertDismissedUid(pvc?.metadata?.uid)}
              />
            }
          >
            {!currentVolumeAttributesClassName
              ? t('VolumeAttributesClass "{{target}}" is pending application.', {
                  target: volumeAttributesClassName,
                })
              : t(
                  'public~Your volume settings are being updated from "{{current}}" to "{{target}}". This may take a few moments.',
                  {
                    current: currentVolumeAttributesClassName,
                    target: volumeAttributesClassName,
                  },
                )}
          </Alert>
        )}
        <SectionHeading text={t('PersistentVolumeClaim details')} />
        {totalCapacityMetric && !loading && (
          <div className="co-pvc-donut">
            <ChartDonut
              ariaDesc={
                availableMetrics ? t('Available versus used capacity') : t('Total capacity')
              }
              ariaTitle={
                availableMetrics ? t('Available versus used capacity') : t('Total capacity')
              }
              height={130}
              width={130}
              innerRadius={innerRadius}
              radius={radius}
              data={donutData}
              labels={({ datum }) => `${datum.y} ${totalCapacity.unit} ${datum.x}`}
              subTitle={availableMetrics ? t('Available') : t('Total')}
              title={availableMetrics ? availableCapacityString : totalCapacityString}
              constrainToVisibleArea
            />
          </div>
        )}
        <Grid hasGutter>
          <GridItem sm={6}>
            <ResourceSummary resource={pvc}>
              <DescriptionListGroup>
                <DescriptionListTerm>{t('Label selector')}</DescriptionListTerm>
                <DescriptionListDescription data-test-id="pvc-name">
                  <Selector selector={labelSelector} kind="PersistentVolume" />
                </DescriptionListDescription>
              </DescriptionListGroup>
            </ResourceSummary>
          </GridItem>
          <GridItem sm={6}>
            <DescriptionList>
              <DescriptionListGroup>
                <DescriptionListTerm>{t('Status')}</DescriptionListTerm>
                <DescriptionListDescription data-test="pvc-status" data-test-id="pvc-status">
                  <PVCStatusComponent pvc={pvc} />
                </DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>{t('Requested capacity')}</DescriptionListTerm>
                <DescriptionListDescription data-test="pvc-requested-capacity">
                  {humanizeBinaryBytes(totalRequestMetric).string}
                </DescriptionListDescription>
              </DescriptionListGroup>
              {storage && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('Capacity')}</DescriptionListTerm>
                  <DescriptionListDescription data-test-id="pvc-capacity">
                    {totalCapacity.string}
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {usedMetrics != null &&
                Number.isFinite(usedMetrics) &&
                _.isEmpty(loadError) &&
                !loading && (
                  <DescriptionListGroup>
                    <DescriptionListTerm>{t('Used')}</DescriptionListTerm>
                    <DescriptionListDescription>
                      {humanizeBinaryBytes(usedMetrics).string}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                )}
              {!_.isEmpty(accessModes) && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('Access modes')}</DescriptionListTerm>
                  <DescriptionListDescription data-test-id="pvc-access-mode">
                    {accessModes.join(', ')}
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
              <DescriptionListGroup>
                <DescriptionListTerm>{t('Volume mode')}</DescriptionListTerm>
                <DescriptionListDescription data-test-id="pvc-volume-mode">
                  {volumeMode || 'Filesystem'}
                </DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>{t('StorageClasses')}</DescriptionListTerm>
                <DescriptionListDescription data-test-id="pvc-storageclass">
                  {storageClassName ? (
                    <ResourceLink kind="StorageClass" name={storageClassName} />
                  ) : (
                    DASH
                  )}
                </DescriptionListDescription>
              </DescriptionListGroup>
              {isVACSupported && volumeAttributesClassName !== currentVolumeAttributesClassName && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('Requested VolumeAttributesClass')}</DescriptionListTerm>
                  <DescriptionListDescription
                    data-test="pvc-requested-vac"
                    data-test-id="pvc-requested-vac"
                  >
                    {volumeAttributesClassName ? (
                      <ResourceLink
                        kind={referenceFor(VolumeAttributesClassModel)}
                        name={volumeAttributesClassName}
                      />
                    ) : (
                      DASH
                    )}
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {isVACSupported && !!currentVolumeAttributesClassName && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('VolumeAttributesClass')}</DescriptionListTerm>
                  <DescriptionListDescription
                    data-test="pvc-current-vac"
                    data-test-id="pvc-current-vac"
                  >
                    <ResourceLink
                      kind={referenceFor(VolumeAttributesClassModel)}
                      name={currentVolumeAttributesClassName}
                    />
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {volumeName && canListPV && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('PersistentVolumes')}</DescriptionListTerm>
                  <DescriptionListDescription data-test-id="persistent-volume">
                    <ResourceLink kind="PersistentVolume" name={volumeName} />
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
            </DescriptionList>
          </GridItem>
        </Grid>
      </PaneBody>
      <PaneBody>
        <SectionHeading text={t('Conditions')} />
        <Conditions conditions={conditions} />
      </PaneBody>
    </>
  );
};

const PersistentVolumeClaimList: FC<PersistentVolumeClaimListProps> = ({
  data,
  loaded,
  ...props
}) => {
  const { t } = useTranslation('public');
  const { columns, resetAllColumnWidths } = usePersistentVolumeClaimColumns();
  const pvcMetrics = useConsoleSelector<PVCMetrics>(({ UI }) => UI.getIn(['metrics', 'pvc']));

  const getDataViewRows = useMemo(() => getDataViewRowsCreator(t, pvcMetrics), [t, pvcMetrics]);

  const pvcStatusFilterOptions = useMemo<DataViewFilterOption[]>(
    () => [
      {
        value: 'Pending',
        label: t('Pending'),
      },
      {
        value: 'Bound',
        label: t('Bound'),
      },
      {
        value: 'Lost',
        label: t('Lost'),
      },
    ],
    [t],
  );

  const initialFilters = useMemo<PersistentVolumeClaimFilters>(
    () => ({ ...initialFiltersDefault, status: [] }),
    [],
  );

  const additionalFilterNodes = useMemo<React.ReactNode[]>(
    () => [
      <DataViewCheckboxFilter
        key="status"
        filterId="status"
        title={t('Status')}
        placeholder={t('Filter by status')}
        options={pvcStatusFilterOptions}
      />,
    ],
    [t, pvcStatusFilterOptions],
  );

  const matchesAdditionalFilters = useCallback(
    (resource: PersistentVolumeClaimKind, filters: PersistentVolumeClaimFilters) => {
      // Status filter
      if (filters.status.length > 0) {
        const status = resource.status.phase;
        if (!filters.status.includes(status)) {
          return false;
        }
      }

      return true;
    },
    [],
  );

  return (
    <Suspense fallback={<LoadingBox />}>
      <ConsoleDataView<PersistentVolumeClaimKind>
        {...props}
        label={t('PersistentVolumeClaims')}
        data={data}
        loaded={loaded}
        columns={columns}
        getDataViewRows={getDataViewRows}
        initialFilters={initialFilters}
        additionalFilterNodes={additionalFilterNodes}
        matchesAdditionalFilters={matchesAdditionalFilters}
        hideColumnManagement
        isResizable
        resetAllColumnWidths={resetAllColumnWidths}
      />
    </Suspense>
  );
};

export const PersistentVolumeClaimsPage: FC<PersistentVolumeClaimsPageProps> = ({
  namespace,
  ...props
}) => {
  const { t } = useTranslation('public');
  const createPropExtensions = useExtensions(isPVCCreateProp);
  const dispatch = useConsoleDispatch();

  const [response, loadError, loading] = usePrometheusPoll({
    endpoint: PrometheusEndpoint.QUERY,
    namespace,
    query: 'kubelet_volume_stats_used_bytes',
  });

  const pvcMetrics =
    _.isEmpty(loadError) && !loading
      ? response?.data?.result?.reduce((acc, item) => {
          _.set(
            acc,
            ['usedCapacity', item?.metric?.namespace, item?.metric?.persistentvolumeclaim],
            Number(item?.value?.[1]),
          );
          return acc;
        }, {})
      : {};

  dispatch(setPVCMetrics(pvcMetrics));

  const initPath = `/k8s/ns/${namespace || 'default'}/persistentvolumeclaims/`;

  const createItems = createPropExtensions.map(({ properties: { label, path } }, i) => ({
    key: i + 1,
    label,
    path,
  }));

  const createProps =
    createPropExtensions.length === 0
      ? { to: initPath.concat('~new/form') }
      : {
          items: Object.assign(
            { 0: 'With Form' },
            ...createItems.map(({ key, label }) => ({ [key]: label })),
          ),
          createLink: (wizardName) => {
            if (wizardName === '0') {
              return initPath.concat('~new/form');
            }
            const item = createItems.find(({ key }) => key.toString() === wizardName);
            return initPath.concat(item.path);
          },
        };

  return (
    <ListPage
      {...props}
      title={t('PersistentVolumeClaims')}
      kind={kind}
      ListComponent={PersistentVolumeClaimList}
      canCreate
      omitFilterToolbar
      createProps={createProps}
      customData={pvcMetrics}
    />
  );
};

export const PersistentVolumeClaimsDetailsPage: FC<DetailsPageProps> = (props) => {
  const { t } = useTranslation('public');

  const customActionMenu = (kindObj, obj) => {
    const resourceKind = referenceFor(kindObj);
    const context = { [resourceKind]: obj };
    return (
      <ActionServiceProvider context={context}>
        {({ actions, options, loaded }) =>
          loaded && (
            <ActionMenu actions={actions} options={options} variant={ActionMenuVariant.DROPDOWN} />
          )
        }
      </ActionServiceProvider>
    );
  };

  return (
    <DetailsPage
      {...props}
      getResourceStatus={(pvc) =>
        pvc.metadata.deletionTimestamp ? t('Terminating') : pvc.status.phase
      }
      customActionMenu={customActionMenu}
      pages={[
        navFactory.details(PVCDetails),
        navFactory.editYaml(),
        navFactory.events(ResourceEventStream),
      ]}
    />
  );
};

type PersistentVolumeClaimFilters = ResourceFilters & {
  status: string[];
};

type PersistentVolumeClaimListProps = {
  data: PersistentVolumeClaimKind[];
  loaded: boolean;
  loadError: unknown;
};

type PersistentVolumeClaimsPageProps = {
  namespace?: string;
  canCreate?: boolean;
  showTitle?: boolean;
};

type PVCStatusProps = { pvc: PersistentVolumeClaimKind };

type PVCDetailsProps = { obj: PersistentVolumeClaimKind };
