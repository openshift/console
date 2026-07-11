import { useMemo, Suspense } from 'react';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Grid,
  GridItem,
} from '@patternfly/react-core';
import * as _ from 'lodash';
import { useTranslation } from 'react-i18next';
import {
  actionsCellProps,
  getNameCellProps,
  nameCellProps,
  ConsoleDataView,
} from '@console/app/src/components/data-view/ConsoleDataView';
import { useColumnWidthSettings } from '@console/app/src/components/data-view/useResizableColumnProps';
import { PodDisruptionBudgetField } from '@console/app/src/components/pdb/PodDisruptionBudgetField';
import { selectorToString } from '@console/dynamic-plugin-sdk/src/utils/k8s';
import { getGroupVersionKindForModel } from '@console/dynamic-plugin-sdk/src/utils/k8s/k8s-ref';
import { ActionServiceProvider } from '@console/shared/src/components/actions/ActionServiceProvider';
import { LazyActionMenu } from '@console/shared/src/components/actions/LazyActionMenu';
import { ActionMenu } from '@console/shared/src/components/actions/menu/ActionMenu';
import { ActionMenuVariant } from '@console/shared/src/components/actions/types';
import { Timestamp } from '@console/shared/src/components/datetime/Timestamp';
import PaneBody from '@console/shared/src/components/layout/PaneBody';
import { Status } from '@console/shared/src/components/status/Status';
import { DASH } from '@console/shared/src/constants/ui';
import { ReplicationControllerModel } from '../models';
import { referenceForModel } from '../module/k8s';
import { ResourceEventStream } from './events';
import { DetailsPage, ListPage, sorts } from './factory';
import { sortResourceByValue } from './factory/Table/sort';
import { AsyncComponent } from './utils/async';
import { ContainerTable } from './utils/container-table';
import { ResourceSummary, ResourcePodCount, RuntimeClass } from './utils/details-page';
import { SectionHeading } from './utils/headings';
import { navFactory, PodsComponent } from './utils/horizontal-nav';
import { OwnerReferences } from './utils/owner-references';
import { ResourceLink } from './utils/resource-link';
import { Selector } from './utils/selector';
import { LoadingBox } from './utils/status-box';
import { VolumesTable } from './volumes-table';
import { ReplicasCount } from './workload-table';

const EnvironmentPage = (props) => (
  <AsyncComponent
    loader={() => import('./environment').then((c) => c.EnvironmentPage)}
    {...props}
  />
);

const envPath = ['spec', 'template', 'spec', 'containers'];
const environmentComponent = (props) => (
  <EnvironmentPage
    obj={props.obj}
    rawEnvData={props.obj.spec.template.spec}
    envPath={envPath}
    readOnly={false}
  />
);

const { details, editYaml, pods, envEditor, events } = navFactory;

const ReplicationControllerPods = (props) => <PodsComponent {...props} showNodes />;

export const ReplicationControllersDetailsPage = (props) => {
  const { t } = useTranslation('public');
  const Details = ({ obj: replicationController }) => {
    const revision = _.get(replicationController, [
      'metadata',
      'annotations',
      'openshift.io/deployment-config.latest-version',
    ]);
    const phase = _.get(replicationController, [
      'metadata',
      'annotations',
      'openshift.io/deployment.phase',
    ]);
    return (
      <>
        <PaneBody>
          <SectionHeading text={t('ReplicationController details')} />
          <Grid hasGutter>
            <GridItem md={6}>
              <ResourceSummary
                resource={replicationController}
                showPodSelector
                showNodeSelector
                showTolerations
              >
                {revision && (
                  <DescriptionListGroup>
                    <DescriptionListTerm>{t('Deployment revision')}</DescriptionListTerm>
                    <DescriptionListDescription>{revision}</DescriptionListDescription>
                  </DescriptionListGroup>
                )}
              </ResourceSummary>
            </GridItem>
            <GridItem md={6}>
              <DescriptionList>
                {phase && (
                  <DescriptionListGroup>
                    <DescriptionListTerm>{t('Phase')}</DescriptionListTerm>
                    <DescriptionListDescription>
                      <Status status={phase} />
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                )}
                <ResourcePodCount resource={replicationController} />
                <RuntimeClass obj={replicationController} />
                <PodDisruptionBudgetField obj={replicationController} />
              </DescriptionList>
            </GridItem>
          </Grid>
        </PaneBody>
        <PaneBody>
          <SectionHeading text={t('Containers')} />
          <ContainerTable containers={replicationController.spec.template.spec.containers} />
        </PaneBody>
        <PaneBody>
          <VolumesTable resource={replicationController} heading={t('Volumes')} />
        </PaneBody>
      </>
    );
  };

  const customActionMenu = (kindObj, obj) => {
    const resourceKind = referenceForModel(kindObj);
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
      getResourceStatus={(resource) =>
        resource?.metadata?.annotations?.['openshift.io/deployment.phase'] || null
      }
      customActionMenu={customActionMenu}
      pages={[
        details(Details),
        editYaml(),
        pods(ReplicationControllerPods),
        envEditor(environmentComponent),
        events(ResourceEventStream),
      ]}
    />
  );
};

const tableColumnInfo = [
  { id: 'name' },
  { id: 'namespace' },
  { id: 'status' },
  { id: 'phase' },
  { id: 'selector' },
  { id: 'owner' },
  { id: 'created' },
  { id: '' },
];

const getDataViewRows = (data, columns) =>
  data.map(({ obj }) => {
    const { name, namespace } = obj.metadata;
    const phase = obj?.metadata?.annotations?.['openshift.io/deployment.phase'];
    const context = { [referenceForModel(ReplicationControllerModel)]: obj };

    const rowCells = {
      [tableColumnInfo[0].id]: {
        cell: (
          <ResourceLink
            groupVersionKind={getGroupVersionKindForModel(ReplicationControllerModel)}
            name={name}
            namespace={namespace}
          />
        ),
        props: getNameCellProps(name),
      },
      [tableColumnInfo[1].id]: {
        cell: <ResourceLink kind="Namespace" name={namespace} />,
      },
      [tableColumnInfo[2].id]: {
        cell: <ReplicasCount obj={obj} kind={referenceForModel(ReplicationControllerModel)} />,
      },
      [tableColumnInfo[3].id]: {
        cell: <Status status={phase} />,
      },
      [tableColumnInfo[4].id]: {
        cell: <Selector selector={obj.spec.selector} namespace={namespace} />,
      },
      [tableColumnInfo[5].id]: {
        cell: <OwnerReferences resource={obj} />,
      },
      [tableColumnInfo[6].id]: {
        cell: <Timestamp timestamp={obj.metadata.creationTimestamp} />,
      },
      [tableColumnInfo[7].id]: {
        cell: <LazyActionMenu context={context} />,
        props: actionsCellProps,
      },
    };

    return columns.map(({ id }) => {
      const cell = rowCells[id]?.cell || DASH;
      return {
        id,
        props: rowCells[id]?.props,
        cell,
      };
    });
  });

const useReplicationControllersColumns = () => {
  const { t } = useTranslation('public');
  const { getResizableProps, resetAllColumnWidths } = useColumnWidthSettings(
    ReplicationControllerModel,
  );

  const columns = useMemo(
    () => [
      {
        title: t('Name'),
        id: tableColumnInfo[0].id,
        sort: 'metadata.name',
        resizableProps: getResizableProps(tableColumnInfo[0].id),
        props: {
          ...nameCellProps,
          modifier: 'nowrap',
        },
      },
      {
        title: t('Namespace'),
        id: tableColumnInfo[1].id,
        sort: 'metadata.namespace',
        resizableProps: getResizableProps(tableColumnInfo[1].id),
        props: {
          modifier: 'nowrap',
        },
      },
      {
        title: t('Status'),
        id: tableColumnInfo[2].id,
        sort: (data, direction) => data.sort(sortResourceByValue(direction, sorts.numReplicas)),
        resizableProps: getResizableProps(tableColumnInfo[2].id),
        props: {
          modifier: 'nowrap',
        },
      },
      {
        title: t('Phase'),
        id: tableColumnInfo[3].id,
        sort: 'metadata.annotations["openshift.io/deployment.phase"]',
        resizableProps: getResizableProps(tableColumnInfo[3].id),
        props: {
          modifier: 'nowrap',
        },
      },
      {
        title: t('Pod selector'),
        id: tableColumnInfo[4].id,
        sort: (data, direction) =>
          data.sort(
            sortResourceByValue(direction, (obj) => selectorToString(obj.spec?.selector ?? {})),
          ),
        props: {
          modifier: 'nowrap',
        },
      },
      {
        title: t('Owner'),
        id: tableColumnInfo[5].id,
        sort: 'metadata.ownerReferences[0].name',
        resizableProps: getResizableProps(tableColumnInfo[5].id),
        props: {
          modifier: 'nowrap',
        },
      },
      {
        title: t('Created'),
        id: tableColumnInfo[6].id,
        sort: 'metadata.creationTimestamp',
        resizableProps: getResizableProps(tableColumnInfo[6].id),
        props: {
          modifier: 'nowrap',
        },
      },
      {
        title: '',
        id: tableColumnInfo[7].id,
        props: {
          ...actionsCellProps,
        },
      },
    ],
    [t, getResizableProps],
  );

  return { columns, resetAllColumnWidths };
};

const ReplicationControllersList = ({ data, loaded, ...props }) => {
  const { columns, resetAllColumnWidths } = useReplicationControllersColumns();

  return (
    <Suspense fallback={<LoadingBox />}>
      <ConsoleDataView
        {...props}
        label={ReplicationControllerModel.labelPlural}
        data={data}
        loaded={loaded}
        columns={columns}
        getDataViewRows={getDataViewRows}
        hideColumnManagement
        isResizable
        resetAllColumnWidths={resetAllColumnWidths}
      />
    </Suspense>
  );
};

export const ReplicationControllersPage = (props) => {
  const { canCreate = true } = props;
  return (
    <ListPage
      {...props}
      kind={referenceForModel(ReplicationControllerModel)}
      ListComponent={ReplicationControllersList}
      canCreate={canCreate}
      omitFilterToolbar
    />
  );
};
