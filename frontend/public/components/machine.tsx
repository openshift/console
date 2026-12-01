import type { FC } from 'react';
import { useMemo, Suspense } from 'react';
import {
  Alert,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Grid,
  GridItem,
} from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { ConsoleDataView } from '@console/app/src/components/data-view/ConsoleDataView';
import NodeIPList from '@console/app/src/components/nodes/NodeIPList';
import { ListPageBody } from '@console/dynamic-plugin-sdk';
import type { ConsoleDataViewColumn } from '@console/dynamic-plugin-sdk/src/extensions/console-types';
import { NoModelError } from '@console/dynamic-plugin-sdk/src/utils/k8s/hooks/k8s-watcher';
import { LazyActionMenu } from '@console/shared/src/components/actions/LazyActionMenu';
import PaneBody from '@console/shared/src/components/layout/PaneBody';
import { Status } from '@console/shared/src/components/status/Status';
import { ALL_NAMESPACES_KEY } from '@console/shared/src/constants/common';
import { DASH } from '@console/shared/src/constants/ui';
import {
  getMachineAddresses,
  getMachineConditions,
  getMachineInstanceType,
  getMachineNodeName,
  getMachineRegion,
  getMachineRole,
  getMachineZone,
  getMachinePhase,
} from '@console/shared/src/selectors/machine';
import { ClusterAPIMachineModel, MachineModel } from '../models';
import type { MachineKind, Selector } from '../module/k8s';
import { referenceFor, referenceForModel } from '../module/k8s';
import { Conditions } from './conditions';
import { ResourceEventStream } from './events';
import { DetailsPage } from './factory/details';
import { ListPageCreateLink } from './factory/ListPage/ListPageCreate';
import ListPageHeader from './factory/ListPage/ListPageHeader';
import { sortResourceByValue } from './factory/Table/sort';
import { DetailsItem } from './utils/details-item';
import { ResourceSummary } from './utils/details-page';
import { SectionHeading } from './utils/headings';
import { navFactory } from './utils/horizontal-nav';
import { useK8sWatchResources } from './utils/k8s-watch-hook';
import { NodeLink, ResourceLink } from './utils/resource-link';
import { LoadingBox } from './utils/status-box';

export const machineReference = referenceForModel(MachineModel);

/** Namespace used for Machine API create when the list is in All namespaces. */
export const MACHINE_API_DEFAULT_NAMESPACE = 'openshift-machine-api';

/**
 * Concrete namespace for Machine / MachineSet create actions.
 * Preserves an explicit namespace; All namespaces falls back to openshift-machine-api.
 */
export const getMachineCreateNamespace = (namespace?: string): string => {
  if (!namespace || namespace === ALL_NAMESPACES_KEY) {
    return MACHINE_API_DEFAULT_NAMESPACE;
  }
  return namespace;
};

const getWatchErrorStatus = (err: unknown): number | undefined =>
  (err as { response?: { status?: number } })?.response?.status;

/** Missing Cluster API CRD/model — treat as "not installed", not a user-visible failure. */
export const isClusterAPINotInstalledError = (err: unknown): boolean =>
  !!err && (err instanceof NoModelError || getWatchErrorStatus(err) === 404);

/** User can list Machine API but not Cluster API resources. */
export const isClusterAPIForbiddenError = (err: unknown): boolean =>
  !!err && getWatchErrorStatus(err) === 403;

/**
 * Errors that must not become page `loadError` on the combined Machines/MachineSets list.
 * A 403 would otherwise make StatusBox render AccessDenied and hide Machine API rows.
 */
export const getClusterAPIWatchError = (err: unknown): unknown => {
  if (!err || isClusterAPINotInstalledError(err) || isClusterAPIForbiddenError(err)) {
    return undefined;
  }
  return err;
};

export type PartialMachineWatchAlertKind = 'forbidden' | 'error';

export type PartialMachineWatchAlert = {
  /** Which API failed while the other still has usable data. */
  failedAPI: 'machine' | 'cluster';
  kind: PartialMachineWatchAlertKind;
  error?: unknown;
};

interface WatchResourceState {
  loaded: boolean;
  loadError?: unknown;
}

export type CombinedMachineListState = {
  loaded: boolean;
  loadError: unknown;
  alert?: PartialMachineWatchAlert;
};

/**
 * Combined Machines/MachineSets list loaded/error/alert.
 * If either API loads successfully, show its rows and warn about the other failure.
 * Page-level error only when neither watch can supply data and a real failure exists.
 * Missing optional Cluster API CRDs stay silent.
 */
export const getCombinedMachineListState = (
  mapWatch: WatchResourceState,
  capiWatch: WatchResourceState,
): CombinedMachineListState => {
  const mapUsable = mapWatch.loaded && !mapWatch.loadError;
  const capiUsable = capiWatch.loaded && !capiWatch.loadError;
  const capiAbsent = isClusterAPINotInstalledError(capiWatch.loadError);
  const mapDone = mapWatch.loaded || !!mapWatch.loadError;
  const capiDone = capiWatch.loaded || !!capiWatch.loadError;

  const loaded = mapUsable || capiUsable || (mapDone && capiDone);

  let loadError: unknown;
  if (!mapUsable && !capiUsable && mapDone && capiDone) {
    loadError = mapWatch.loadError || (capiAbsent ? undefined : capiWatch.loadError);
  }

  let alert: PartialMachineWatchAlert | undefined;
  if (mapUsable && capiWatch.loadError && !capiAbsent) {
    alert = {
      failedAPI: 'cluster',
      kind: isClusterAPIForbiddenError(capiWatch.loadError) ? 'forbidden' : 'error',
      error: capiWatch.loadError,
    };
  } else if (capiUsable && mapWatch.loadError) {
    alert = {
      failedAPI: 'machine',
      kind: getWatchErrorStatus(mapWatch.loadError) === 403 ? 'forbidden' : 'error',
      error: mapWatch.loadError,
    };
  }

  return { loaded, loadError, alert };
};

/**
 * Machines list loaded/error/alert for the combined page vs MachineSet Machines tab.
 * When `matchClusterAPI` is set, only the selected API's watch may affect the tab.
 */
export const getMachinePageWatchState = (
  matchClusterAPI: boolean | undefined,
  mapMachines: WatchResourceState,
  capiMachines: WatchResourceState,
): CombinedMachineListState => {
  if (matchClusterAPI === true) {
    return {
      loaded: capiMachines.loaded || !!capiMachines.loadError,
      loadError: capiMachines.loadError,
    };
  }
  if (matchClusterAPI === false) {
    return {
      loaded: mapMachines.loaded,
      loadError: mapMachines.loadError,
    };
  }
  return getCombinedMachineListState(mapMachines, capiMachines);
};

/** Page-level warning when one of the dual watches fails but the other can still show rows. */
export const PartialMachineWatchAlertBanner: FC<{ alert?: PartialMachineWatchAlert }> = ({
  alert,
}) => {
  const { t } = useTranslation('public');
  if (!alert) {
    return null;
  }

  const isCluster = alert.failedAPI === 'cluster';

  if (alert.kind === 'forbidden') {
    return (
      <Alert
        isInline
        className="co-alert"
        variant="warning"
        title={
          isCluster
            ? t('Cluster API resources could not be listed')
            : t('Machine API resources could not be listed')
        }
      >
        {isCluster
          ? t(
              'You do not have permission to list Cluster API resources. Machine API resources are still shown.',
            )
          : t(
              'You do not have permission to list Machine API resources. Cluster API resources are still shown.',
            )}
      </Alert>
    );
  }

  const fallbackMessage = isCluster
    ? t('Cluster API resources could not be loaded. Machine API resources are still shown.')
    : t('Machine API resources could not be loaded. Cluster API resources are still shown.');
  const message = (alert.error as { message?: string })?.message || fallbackMessage;

  return (
    <Alert
      isInline
      className="co-alert"
      variant="danger"
      title={
        isCluster
          ? t('Cluster API resources could not be loaded')
          : t('Machine API resources could not be loaded')
      }
    >
      {message}
    </Alert>
  );
};

/** @deprecated Use PartialMachineWatchAlertBanner with getCombinedMachineListState.alert */
export const ClusterAPIWatchAlert: FC<{ error: unknown }> = ({ error }) => {
  if (!error || isClusterAPINotInstalledError(error)) {
    return null;
  }
  const alert: PartialMachineWatchAlert = {
    failedAPI: 'cluster',
    kind: isClusterAPIForbiddenError(error) ? 'forbidden' : 'error',
    error,
  };
  return <PartialMachineWatchAlertBanner alert={alert} />;
};

const tableColumnInfo = [
  { id: 'name' },
  { id: 'namespace' },
  { id: 'nodeRef' },
  { id: 'phase' },
  { id: 'provider' },
  { id: 'region' },
  { id: 'avail' },
  { id: '' },
];

const getMachineProviderState = (obj: MachineKind): string =>
  obj?.status?.providerStatus?.instanceState;

const getDataViewRows = (
  data: { obj: MachineKind }[],
  columns: ConsoleDataViewColumn<MachineKind>[],
) =>
  data.map(({ obj }: { obj: MachineKind }) => {
    const { name, namespace } = obj.metadata;
    const kindRef = referenceFor(obj) || machineReference;
    const nodeName = getMachineNodeName(obj);
    const region = getMachineRegion(obj);
    const zone = getMachineZone(obj);
    const providerState = getMachineProviderState(obj);

    const rowCells = {
      [tableColumnInfo[0].id]: {
        cell: <ResourceLink kind={kindRef} name={name} namespace={namespace} />,
      },
      [tableColumnInfo[1].id]: {
        cell: <ResourceLink kind="Namespace" name={namespace} />,
      },
      [tableColumnInfo[2].id]: {
        cell: nodeName ? <NodeLink name={nodeName} /> : DASH,
      },
      [tableColumnInfo[3].id]: {
        cell: <Status status={getMachinePhase(obj)} />,
      },
      [tableColumnInfo[4].id]: {
        cell: providerState ?? DASH,
      },
      [tableColumnInfo[5].id]: {
        cell: region || DASH,
      },
      [tableColumnInfo[6].id]: {
        cell: zone || DASH,
      },
      [tableColumnInfo[7].id]: {
        cell: <LazyActionMenu context={{ [kindRef]: obj }} />,
      },
    };

    return columns.map(({ id }) => {
      const cell = rowCells[id]?.cell || DASH;
      return {
        id,
        cell,
      };
    });
  });

const MachineDetails: FC<MachineDetailsProps> = ({ obj }: { obj: MachineKind }) => {
  const nodeName = getMachineNodeName(obj);
  const machineRole = getMachineRole(obj);
  const instanceType = getMachineInstanceType(obj);
  const region = getMachineRegion(obj);
  const zone = getMachineZone(obj);
  const providerState = getMachineProviderState(obj);
  const { t } = useTranslation('public');
  return (
    <>
      <PaneBody>
        <SectionHeading text={t('Machine details')} />
        <Grid hasGutter>
          <GridItem sm={6}>
            <ResourceSummary resource={obj} />
          </GridItem>
          <GridItem sm={6}>
            <DescriptionList>
              <DetailsItem label={t('Phase')} obj={obj} path="status.phase">
                <Status status={getMachinePhase(obj)} />
              </DetailsItem>
              <DetailsItem
                label={t('Provider state')}
                obj={obj}
                path="status.providerStatus.instanceState"
              >
                {providerState}
              </DetailsItem>
              {nodeName && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('Node')}</DescriptionListTerm>
                  <DescriptionListDescription>
                    <NodeLink name={nodeName} />
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {machineRole && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('Machine role')}</DescriptionListTerm>
                  <DescriptionListDescription>{machineRole}</DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {instanceType && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('Instance type')}</DescriptionListTerm>
                  <DescriptionListDescription>{instanceType}</DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {region && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('Region')}</DescriptionListTerm>
                  <DescriptionListDescription>{region}</DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {zone && (
                <DescriptionListGroup>
                  <DescriptionListTerm>{t('Availability zone')}</DescriptionListTerm>
                  <DescriptionListDescription>{zone}</DescriptionListDescription>
                </DescriptionListGroup>
              )}
              <DescriptionListGroup>
                <DescriptionListTerm>{t('Machine addresses')}</DescriptionListTerm>
                <DescriptionListDescription>
                  <NodeIPList ips={getMachineAddresses(obj)} expand />
                </DescriptionListDescription>
              </DescriptionListGroup>
            </DescriptionList>
          </GridItem>
        </Grid>
      </PaneBody>
      <PaneBody>
        <SectionHeading text={t('Conditions')} />
        <Conditions conditions={getMachineConditions(obj)} />
      </PaneBody>
    </>
  );
};

type MachineListProps = {
  data: MachineKind[];
  loaded: boolean;
  loadError?: any;
  hideNameLabelFilters?: boolean;
  hideLabelFilter?: boolean;
  hideColumnManagement?: boolean;
};

const useMachineColumns = (): {
  columns: ConsoleDataViewColumn<MachineKind>[];
} => {
  const { t } = useTranslation('public');

  const columns: ConsoleDataViewColumn<MachineKind>[] = useMemo(
    () => [
      {
        type: 'name' as const,
        id: tableColumnInfo[0].id,
      },
      {
        type: 'namespace' as const,
        id: tableColumnInfo[1].id,
      },
      {
        title: t('Node'),
        id: tableColumnInfo[2].id,
        sort: 'status.nodeRef.name',
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Phase'),
        id: tableColumnInfo[3].id,
        sort: (data, direction) => data.sort(sortResourceByValue(direction, getMachinePhase)),
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Provider state'),
        id: tableColumnInfo[4].id,
        sort: 'status.providerStatus.instanceState',
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Region'),
        id: tableColumnInfo[5].id,
        sort: (data, direction) => data.sort(sortResourceByValue(direction, getMachineRegion)),
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Availability zone'),
        id: tableColumnInfo[6].id,
        sort: (data, direction) => data.sort(sortResourceByValue(direction, getMachineZone)),
        props: {
          modifier: 'nowrap' as const,
        },
      },
      { type: 'actions' as const, id: tableColumnInfo[7].id },
    ],
    [t],
  );

  return { columns };
};

const MachineList: FC<MachineListProps> = ({ data, loaded, loadError, ...props }) => {
  const { columns } = useMachineColumns();

  return (
    <Suspense fallback={<LoadingBox />}>
      <ConsoleDataView<MachineKind>
        {...props}
        id={MachineModel}
        label={MachineModel.labelPlural}
        data={data}
        loaded={loaded}
        loadError={loadError}
        columns={columns}
        getDataViewRows={getDataViewRows}
      />
    </Suspense>
  );
};

export const MachinePage: FC<MachinePageProps> = ({
  selector,
  namespace,
  showTitle = true,
  hideLabelFilter,
  hideNameLabelFilters,
  hideColumnManagement,
  matchClusterAPI,
}) => {
  const watchedResources = useMemo(
    () => ({
      mapMachines: {
        kind: referenceForModel(MachineModel),
        isList: true,
        selector,
        namespace,
      },
      capiMachines: {
        kind: referenceForModel(ClusterAPIMachineModel),
        isList: true,
        selector,
        namespace,
        optional: true,
      },
    }),
    [namespace, selector],
  );

  const { mapMachines, capiMachines } = useK8sWatchResources<{
    mapMachines: MachineKind[];
    capiMachines: MachineKind[];
  }>(watchedResources);

  const machines = useMemo(() => {
    if (matchClusterAPI === true) {
      return capiMachines.data || [];
    }
    if (matchClusterAPI === false) {
      return mapMachines.data || [];
    }
    return [...(mapMachines.data || []), ...(capiMachines.data || [])];
  }, [mapMachines.data, capiMachines.data, matchClusterAPI]);
  const { loaded, loadError, alert } = getMachinePageWatchState(
    matchClusterAPI,
    mapMachines,
    capiMachines,
  );

  const machineGVK = referenceForModel(MachineModel);
  const createNamespace = getMachineCreateNamespace(namespace);
  const createAccessReview = {
    groupVersionKind: machineGVK,
    namespace: createNamespace,
  };
  const createTo = `/k8s/ns/${createNamespace}/${machineGVK}/~new`;

  const { t } = useTranslation('public');
  return (
    <>
      <ListPageHeader title={showTitle ? t(MachineModel.labelPluralKey) : undefined}>
        <ListPageCreateLink createAccessReview={createAccessReview} to={createTo}>
          {t('Create Machine')}
        </ListPageCreateLink>
      </ListPageHeader>
      <ListPageBody>
        {matchClusterAPI === undefined && <PartialMachineWatchAlertBanner alert={alert} />}
        <MachineList
          data={machines}
          loaded={loaded}
          loadError={loadError}
          hideNameLabelFilters={hideNameLabelFilters}
          hideLabelFilter={hideLabelFilter}
          hideColumnManagement={hideColumnManagement}
        />
      </ListPageBody>
    </>
  );
};

export const MachineDetailsPage: FC<MachineDetailsPageProps> = (props) => (
  <DetailsPage
    {...props}
    kind={props.kind || machineReference}
    pages={[
      navFactory.details(MachineDetails),
      navFactory.editYaml(),
      navFactory.events(ResourceEventStream),
    ]}
    getResourceStatus={getMachinePhase}
  />
);

type MachineDetailsProps = {
  obj: MachineKind;
};

type MachineDetailsPageProps = {
  kind?: string;
  [key: string]: any;
};

export type MachinePageProps = {
  showTitle?: boolean;
  namespace?: string;
  selector?: Selector;
  hideLabelFilter?: boolean;
  hideNameLabelFilters?: boolean;
  hideColumnManagement?: boolean;
  /** When set (MachineSet Machines tab), only show Machines from that API group. */
  matchClusterAPI?: boolean;
};
