import type { FC } from 'react';
import { createContext, useContext, useMemo, Suspense, useCallback } from 'react';
import {
  Tooltip,
  Button,
  Card,
  DescriptionList,
  DescriptionListGroup,
  DescriptionListTerm,
  DescriptionListDescription,
  Grid,
  GridItem,
} from '@patternfly/react-core';
import { RhUiEditIcon } from '@patternfly/react-icons';
import { useTranslation } from 'react-i18next';
import { ConsoleDataView } from '@console/app/src/components/data-view/ConsoleDataView';
import { ListPageBody } from '@console/dynamic-plugin-sdk';
import type { ConsoleDataViewColumn } from '@console/dynamic-plugin-sdk/src/extensions/console-types';
import type { ConfigureCountModalProps } from '@console/internal/components/modals/configure-count-modal';
import { useConfigureCountModal } from '@console/internal/components/modals/configure-count-modal';
import {
  useK8sWatchResource,
  useK8sWatchResources,
} from '@console/internal/components/utils/k8s-watch-hook';
import { LazyActionMenu } from '@console/shared/src/components/actions/LazyActionMenu';
import PaneBody from '@console/shared/src/components/layout/PaneBody';
import PaneBodyGroup from '@console/shared/src/components/layout/PaneBodyGroup';
import { DASH } from '@console/shared/src/constants/ui';
import {
  findMachineForMachineSet,
  getMachineAWSPlacement,
  getMachineNode,
  getMachineRole,
  isClusterAPIResource,
} from '@console/shared/src/selectors/machine';
import { getMachineSetInstanceType } from '@console/shared/src/selectors/machineSet';
import {
  ClusterAPIMachineModel,
  ClusterAPIMachineSetModel,
  MachineModel,
  MachineSetModel,
  NodeModel,
} from '../models';
import type {
  K8sKind,
  K8sResourceKind,
  MachineDeploymentKind,
  MachineSetKind,
  MachineKind,
  NodeKind,
  Selector as SelectorType,
} from '../module/k8s';
import { referenceFor, referenceForModel } from '../module/k8s';
import { MachinesCell } from './control-plane-machine-set';
import { ResourceEventStream } from './events';
import { DetailsPage } from './factory/details';
import { ListPageCreateLink } from './factory/ListPage/ListPageCreate';
import ListPageHeader from './factory/ListPage/ListPageHeader';
import { sortResourceByValue } from './factory/Table/sort';
import {
  getCombinedMachineListState,
  getMachineCreateNamespace,
  MachinePage,
  PartialMachineWatchAlertBanner,
} from './machine';
import { ResourceSummary } from './utils/details-page';
import { SectionHeading } from './utils/headings';
import { navFactory } from './utils/horizontal-nav';
import { useAccessReview } from './utils/rbac';
import { ResourceLink, resourcePath } from './utils/resource-link';
import { Selector } from './utils/selector';
import { LoadingBox } from './utils/status-box';
import { convertToBaseValue, formatBytesAsGiB } from './utils/units';

const CapacityResolverContext = createContext<CapacityResolverContextType | null>(null);

const CPUCell: FC<{ obj: MachineSetKind }> = ({ obj }) => {
  const { t } = useTranslation('public');
  const context = useContext(CapacityResolverContext);
  if (!context) {
    return <span>{DASH}</span>;
  }
  const { cpu } = context.capacityResolver(obj);
  return <span>{t('{{count}} core', { count: cpu })}</span>;
};

const MemoryCell: FC<{ obj: MachineSetKind }> = ({ obj }) => {
  const { t } = useTranslation('public');
  const context = useContext(CapacityResolverContext);
  if (!context) {
    return <span>{DASH}</span>;
  }
  const { memory } = context.capacityResolver(obj);
  return <span>{t('{{memory}} GiB', { memory })}</span>;
};

const NodesResource = {
  isList: true,
  kind: NodeModel.kind,
  namespaced: false,
};

const useMachineCountModal = ({ resource }: ConfigureCountModalProps) => {
  const resourceKind = isClusterAPIResource(resource) ? ClusterAPIMachineSetModel : MachineSetModel;
  const launchModal = useConfigureCountModal({
    resourceKind,
    resource,
    titleKey: 'public~Edit Machine count',
    // t('public~{{resourceKind}} maintain the proper number of healthy machines.')
    messageKey: 'public~{{resourceKind}} maintain the proper number of healthy machines.',
    messageVariables: { resourceKind: resourceKind.labelPlural },
    path: '/spec/replicas',
    buttonTextKey: 'public~Save',
  });

  return useCallback(() => {
    launchModal();
  }, [launchModal]);
};

const machineReference = referenceForModel(MachineModel);
const machineSetReference = referenceForModel(MachineSetModel);
const clusterAPIMachineReference = referenceForModel(ClusterAPIMachineModel);

// `spec.replicas` defaults to 1 if not specified. Make sure to differentiate between undefined and 0.
const getDesiredReplicas = (machineSet: MachineSetKind | MachineDeploymentKind) =>
  machineSet?.spec?.replicas ?? 1;
const getReplicas = (machineSet: MachineSetKind | MachineDeploymentKind) =>
  machineSet?.status?.replicas || 0;
const getReadyReplicas = (machineSet: MachineSetKind | MachineDeploymentKind) =>
  machineSet?.status?.readyReplicas || 0;
const getAvailableReplicas = (machineSet: MachineSetKind | MachineDeploymentKind) =>
  machineSet?.status?.availableReplicas || 0;

const tableColumnInfo = [
  { id: 'name' },
  { id: 'namespace' },
  { id: 'machines' },
  { id: 'instanceType' },
  { id: 'cpu' },
  { id: 'memory' },
  { id: '' },
];

const MachineCounts: FC<MachineCountsProps> = ({ resourceKind, resource }) => {
  const editReplicas = useMachineCountModal({ resource });
  const desiredReplicas = getDesiredReplicas(resource);
  const replicas = getReplicas(resource);
  const readyReplicas = getReadyReplicas(resource);
  const availableReplicas = getAvailableReplicas(resource);

  const canUpdate = useAccessReview({
    group: resourceKind.apiGroup,
    resource: resourceKind.plural,
    verb: 'patch',
    name: resource.metadata.name,
    namespace: resource.metadata.namespace,
  });
  const { t } = useTranslation('public');
  const desiredReplicasText = `${desiredReplicas}  ${t('machine', {
    count: desiredReplicas,
  })}`;

  return (
    <PaneBodyGroup>
      <DescriptionList className="co-detail-table">
        <Card>
          <DescriptionListTerm>{t('Desired count')}</DescriptionListTerm>
          <DescriptionListDescription>
            {canUpdate ? (
              <Button
                icon={<RhUiEditIcon />}
                iconPosition="end"
                variant="link"
                type="button"
                isInline
                onClick={() => editReplicas()}
              >
                {desiredReplicasText}
              </Button>
            ) : (
              desiredReplicasText
            )}
          </DescriptionListDescription>
        </Card>
        <Card>
          <DescriptionListTerm>{t('Current count')}</DescriptionListTerm>
          <DescriptionListDescription>
            <Tooltip content={t('The most recently observed number of replicas.')}>
              <span>{t('{{replicas}} machine', { replicas, count: replicas })}</span>
            </Tooltip>
          </DescriptionListDescription>
        </Card>
        <Card>
          <DescriptionListTerm>{t('Ready count')}</DescriptionListTerm>
          <DescriptionListDescription>
            <Tooltip
              content={t(
                'The number of ready replicas for this MachineSet. A machine is considered ready when the node has been created and is ready.',
              )}
            >
              <span>
                {t('{{readyReplicas}} machine', {
                  readyReplicas,
                  count: readyReplicas,
                })}
              </span>
            </Tooltip>
          </DescriptionListDescription>
        </Card>
        <Card>
          <DescriptionListTerm>{t('Available count')}</DescriptionListTerm>
          <DescriptionListDescription>
            <Tooltip
              content={t(
                'The number of available replicas (ready for at least minReadySeconds) for this MachineSet.',
              )}
            >
              <span>
                {t('{{availableReplicas}} machine', {
                  availableReplicas,
                  count: availableReplicas,
                })}
              </span>
            </Tooltip>
          </DescriptionListDescription>
        </Card>
      </DescriptionList>
    </PaneBodyGroup>
  );
};

const MachineTabPage: FC<MachineTabPageProps> = ({ obj }) => (
  <MachinePage
    namespace={obj.metadata.namespace}
    showTitle={false}
    selector={obj.spec.selector}
    matchClusterAPI={isClusterAPIResource(obj)}
  />
);

const MachineSetDetails: FC<MachineSetDetailsProps> = ({ obj }) => {
  const machineRole = getMachineRole(obj);
  const { availabilityZone, region } = getMachineAWSPlacement(obj);
  const instanceType = getMachineSetInstanceType(obj);
  const resourceKind = isClusterAPIResource(obj) ? ClusterAPIMachineSetModel : MachineSetModel;
  const relatedMachineRef = isClusterAPIResource(obj)
    ? clusterAPIMachineReference
    : machineReference;
  const { t } = useTranslation('public');
  return (
    <PaneBody>
      <SectionHeading text={t('MachineSet details')} />
      <MachineCounts resourceKind={resourceKind} resource={obj} />
      <Grid hasGutter>
        <GridItem md={6}>
          <ResourceSummary resource={obj}>
            <DescriptionListGroup>
              <DescriptionListTerm>{t('Selector')}</DescriptionListTerm>
              <DescriptionListDescription>
                <Selector
                  kind={relatedMachineRef}
                  selector={obj.spec?.selector}
                  namespace={obj.metadata.namespace}
                />
              </DescriptionListDescription>
            </DescriptionListGroup>
            <DescriptionListGroup>
              <DescriptionListTerm>{t('Instance type')}</DescriptionListTerm>
              <DescriptionListDescription>{instanceType || '-'}</DescriptionListDescription>
            </DescriptionListGroup>
            {machineRole && (
              <DescriptionListGroup>
                <DescriptionListTerm>{t('Machine role')}</DescriptionListTerm>
                <DescriptionListDescription>{machineRole}</DescriptionListDescription>
              </DescriptionListGroup>
            )}
            {region && (
              <DescriptionListGroup>
                <DescriptionListTerm>{t('Region')}</DescriptionListTerm>
                <DescriptionListDescription>{region}</DescriptionListDescription>
              </DescriptionListGroup>
            )}
            {availabilityZone && (
              <DescriptionListGroup>
                <DescriptionListTerm>{t('Availability zone')}</DescriptionListTerm>
                <DescriptionListDescription>{availabilityZone}</DescriptionListDescription>
              </DescriptionListGroup>
            )}
          </ResourceSummary>
        </GridItem>
      </Grid>
    </PaneBody>
  );
};

const useMachineSetColumns = (): {
  columns: ConsoleDataViewColumn<MachineSetKind>[];
} => {
  const { t } = useTranslation('public');
  const context = useContext(CapacityResolverContext);

  const columns: ConsoleDataViewColumn<MachineSetKind>[] = useMemo(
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
        title: t('Machines'),
        id: tableColumnInfo[2].id,
        sort: 'status.readyReplicas',
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Instance type'),
        id: tableColumnInfo[3].id,
        sort: (data, direction) =>
          data.sort(sortResourceByValue(direction, getMachineSetInstanceType)),
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('CPU'),
        id: tableColumnInfo[4].id,
        sort: context
          ? (data, direction) =>
              data.sort(sortResourceByValue(direction, (obj) => context.capacityResolver(obj).cpu))
          : undefined,
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Memory'),
        id: tableColumnInfo[5].id,
        sort: context
          ? (data, direction) =>
              data.sort(
                sortResourceByValue(direction, (obj) => context.capacityResolver(obj).memory),
              )
          : undefined,
        props: {
          modifier: 'nowrap' as const,
        },
      },
      { type: 'actions' as const, id: tableColumnInfo[6].id },
    ],
    [t, context],
  );

  return { columns };
};

const getDataViewRows = (
  data: { obj: MachineSetKind }[],
  columns: ConsoleDataViewColumn<MachineSetKind>[],
) =>
  data.map(({ obj }: { obj: MachineSetKind }) => {
    const { name, namespace } = obj.metadata;
    const kindRef = referenceFor(obj) || machineSetReference;
    const readyReplicas = getReadyReplicas(obj);
    const desiredReplicas = getDesiredReplicas(obj);
    const instanceType = getMachineSetInstanceType(obj);

    const rowCells = {
      [tableColumnInfo[0].id]: {
        cell: <ResourceLink kind={kindRef} name={name} namespace={namespace} />,
      },
      [tableColumnInfo[1].id]: {
        cell: <ResourceLink kind="Namespace" name={namespace} />,
      },
      [tableColumnInfo[2].id]: {
        cell: (
          <MachinesCell
            desiredReplicas={desiredReplicas}
            readyReplicas={readyReplicas}
            path={resourcePath(kindRef, name, namespace)}
          />
        ),
      },
      [tableColumnInfo[3].id]: {
        cell: instanceType || DASH,
      },
      [tableColumnInfo[4].id]: {
        cell: <CPUCell obj={obj} />,
      },
      [tableColumnInfo[5].id]: {
        cell: <MemoryCell obj={obj} />,
      },
      [tableColumnInfo[6].id]: {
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

const MachineSetListContent: FC<MachineSetListProps> = ({ data, loaded, loadError, ...props }) => {
  const { columns } = useMachineSetColumns();

  return (
    <Suspense fallback={<LoadingBox />}>
      <ConsoleDataView<MachineSetKind>
        {...props}
        id={MachineSetModel}
        label={MachineSetModel.labelPlural}
        data={data}
        loaded={loaded}
        loadError={loadError}
        columns={columns}
        getDataViewRows={getDataViewRows}
      />
    </Suspense>
  );
};

const MachineSetList: FC<MachineSetListProps> = ({ data, loaded, loadError, ...props }) => {
  const machineWatches = useK8sWatchResources<{
    mapMachines: MachineKind[];
    capiMachines: MachineKind[];
  }>({
    mapMachines: {
      isList: true,
      kind: referenceForModel(MachineModel),
    },
    capiMachines: {
      isList: true,
      kind: referenceForModel(ClusterAPIMachineModel),
      optional: true,
    },
  });
  const [nodes] = useK8sWatchResource<NodeKind[]>(NodesResource);

  const machines = useMemo(
    () => [...(machineWatches.mapMachines.data || []), ...(machineWatches.capiMachines.data || [])],
    [machineWatches.mapMachines.data, machineWatches.capiMachines.data],
  );

  const capacityResolver = useCallback(
    (obj: MachineSetKind) => {
      const machine = findMachineForMachineSet(obj, machines ?? []);
      // Machine API matches nodeRef.uid; Cluster API v1beta2 typically only has name.
      const node = machine ? getMachineNode(machine, nodes ?? []) : undefined;
      const { cpu, memory } = node?.status?.capacity ?? {};
      return {
        cpu: convertToBaseValue(cpu) ?? 0,
        memory: formatBytesAsGiB(convertToBaseValue(memory) ?? 0),
      };
    },
    [machines, nodes],
  );

  const contextValue = useMemo(() => ({ capacityResolver }), [capacityResolver]);

  return (
    <CapacityResolverContext.Provider value={contextValue}>
      <MachineSetListContent data={data} loaded={loaded} loadError={loadError} {...props} />
    </CapacityResolverContext.Provider>
  );
};

export const MachineSetPage: FC<MachineSetPageProps> = ({
  namespace,
  selector,
  showTitle = true,
  hideLabelFilter,
  hideNameLabelFilters,
  hideColumnManagement,
}) => {
  const watchedResources = useMemo(
    () => ({
      mapMachineSets: {
        isList: true,
        kind: referenceForModel(MachineSetModel),
        selector,
        namespace,
      },
      capiMachineSets: {
        isList: true,
        kind: referenceForModel(ClusterAPIMachineSetModel),
        selector,
        namespace,
        optional: true,
      },
    }),
    [namespace, selector],
  );

  const { mapMachineSets, capiMachineSets } = useK8sWatchResources<{
    mapMachineSets: MachineSetKind[];
    capiMachineSets: MachineSetKind[];
  }>(watchedResources);

  const machineSets = useMemo(
    () => [...(mapMachineSets.data || []), ...(capiMachineSets.data || [])],
    [mapMachineSets.data, capiMachineSets.data],
  );
  const { loaded, loadError, alert } = getCombinedMachineListState(mapMachineSets, capiMachineSets);

  const machineSetGVK = referenceForModel(MachineSetModel);
  const createNamespace = getMachineCreateNamespace(namespace);
  const createAccessReview = {
    groupVersionKind: machineSetGVK,
    namespace: createNamespace,
  };
  const createTo = `/k8s/ns/${createNamespace}/${machineSetGVK}/~new`;

  const { t } = useTranslation('public');
  return (
    <>
      <ListPageHeader title={showTitle ? t('MachineSets') : undefined}>
        <ListPageCreateLink createAccessReview={createAccessReview} to={createTo}>
          {t('Create MachineSet')}
        </ListPageCreateLink>
      </ListPageHeader>
      <ListPageBody>
        <PartialMachineWatchAlertBanner alert={alert} />
        <MachineSetList
          data={machineSets}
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

export const MachineSetDetailsPage: FC<MachineSetDetailsPageProps> = (props) => (
  <DetailsPage
    {...props}
    kind={props.kind || machineSetReference}
    customActionMenu={(_kindObj: K8sKind, obj: K8sResourceKind) => (
      <LazyActionMenu context={{ [referenceFor(obj) || machineSetReference]: obj }} />
    )}
    pages={[
      navFactory.details(MachineSetDetails),
      navFactory.editYaml(),
      navFactory.machines(MachineTabPage),
      navFactory.events(ResourceEventStream),
    ]}
  />
);

type MachineSetListProps = {
  data: MachineSetKind[];
  loaded: boolean;
  loadError?: any;
  hideNameLabelFilters?: boolean;
  hideLabelFilter?: boolean;
  hideColumnManagement?: boolean;
};

type MachineCountsProps = {
  resourceKind: K8sKind;
  resource: MachineSetKind | MachineDeploymentKind;
};

export type MachineTabPageProps = {
  obj: MachineSetKind;
};

type MachineSetDetailsProps = {
  obj: MachineSetKind;
};

type MachineSetDetailsPageProps = {
  kind?: string;
  [key: string]: any;
};

export type MachineSetPageProps = {
  showTitle?: boolean;
  namespace?: string;
  selector?: SelectorType;
  hideLabelFilter?: boolean;
  hideNameLabelFilters?: boolean;
  hideColumnManagement?: boolean;
};

type CapacityResolverContextType = {
  capacityResolver: (obj: MachineSetKind) => { cpu: number; memory: string };
};
