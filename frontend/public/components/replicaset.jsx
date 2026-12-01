// TODO file should be renamed replica-set.jsx to match convention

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
  ConsoleDataView,
  nameCellProps,
  getLabelsColumnWidthStyleProp,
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
import { DASH } from '@console/shared/src/constants/ui';
import { ReplicaSetModel } from '../models';
import { referenceFor, referenceForModel } from '../module/k8s';
import { ResourceEventStream } from './events';
import { DetailsPage } from './factory/details';
import { ListPage } from './factory/list-page';
import { sorts } from './factory/table';
import { sortResourceByValue } from './factory/Table/sort';
import { AsyncComponent } from './utils/async';
import { ContainerTable } from './utils/container-table';
import { ResourceSummary, ResourcePodCount, RuntimeClass } from './utils/details-page';
import { SectionHeading } from './utils/headings';
import { navFactory, PodsComponent } from './utils/horizontal-nav';
import { LabelList } from './utils/label-list';
import { OwnerReferences } from './utils/owner-references';
import { ResourceLink } from './utils/resource-link';
import { Selector } from './utils/selector';
import { LoadingBox } from './utils/status-box';
import { VolumesTable } from './volumes-table';
import { ReplicasCount } from './workload-table';

const Details = ({ obj: replicaSet }) => {
  const revision = _.get(replicaSet, [
    'metadata',
    'annotations',
    'deployment.kubernetes.io/revision',
  ]);
  const { t } = useTranslation('public');
  return (
    <>
      <PaneBody>
        <SectionHeading text={t('ReplicaSet details')} />
        <Grid hasGutter>
          <GridItem md={6}>
            <ResourceSummary resource={replicaSet} showPodSelector showNodeSelector showTolerations>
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
              <ResourcePodCount resource={replicaSet} />
              <RuntimeClass obj={replicaSet} />
              <PodDisruptionBudgetField obj={replicaSet} />
            </DescriptionList>
          </GridItem>
        </Grid>
      </PaneBody>
      <PaneBody>
        <SectionHeading text={t('Containers')} />
        <ContainerTable containers={replicaSet.spec.template.spec.containers} />
      </PaneBody>
      <PaneBody>
        <VolumesTable resource={replicaSet} heading={t('Volumes')} />
      </PaneBody>
    </>
  );
};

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

const ReplicaSetPods = (props) => <PodsComponent {...props} showNodes />;

const { details, editYaml, pods, envEditor, events } = navFactory;
const ReplicaSetsDetailsPage = (props) => {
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
      customActionMenu={customActionMenu}
      pages={[
        details(Details),
        editYaml(),
        pods(ReplicaSetPods),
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
  { id: 'labels' },
  { id: 'selector' },
  { id: 'owner' },
  { id: 'created' },
  { id: '' },
];

const getDataViewRows = (data, columns) =>
  data.map(({ obj }) => {
    const { name, namespace } = obj.metadata;
    const kind = referenceForModel(ReplicaSetModel);
    const resourceKind = referenceFor(obj);
    const context = { [resourceKind]: obj };

    const rowCells = {
      [tableColumnInfo[0].id]: {
        cell: (
          <ResourceLink
            groupVersionKind={getGroupVersionKindForModel(ReplicaSetModel)}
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
        cell: <ReplicasCount obj={obj} kind={kind} />,
      },
      [tableColumnInfo[3].id]: {
        cell: <LabelList kind={kind} labels={obj.metadata.labels} />,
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

const useReplicaSetsColumns = () => {
  const { t } = useTranslation('public');
  const { getResizableProps, getWidth, resetAllColumnWidths } =
    useColumnWidthSettings(ReplicaSetModel);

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
        title: t('Labels'),
        id: tableColumnInfo[3].id,
        sort: 'metadata.labels',
        resizableProps: getResizableProps(tableColumnInfo[3].id),
        props: {
          modifier: 'nowrap',
          ...getLabelsColumnWidthStyleProp(getWidth(tableColumnInfo[3].id)),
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
    [t, getResizableProps, getWidth],
  );

  return { columns, resetAllColumnWidths };
};

const ReplicaSetsList = ({ data, loaded, ...props }) => {
  const { columns, resetAllColumnWidths } = useReplicaSetsColumns();

  return (
    <Suspense fallback={<LoadingBox />}>
      <ConsoleDataView
        {...props}
        label={ReplicaSetModel.labelPlural}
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
const ReplicaSetsPage = (props) => {
  const { canCreate = true } = props;
  return (
    <ListPage
      {...props}
      kind={referenceForModel(ReplicaSetModel)}
      ListComponent={ReplicaSetsList}
      canCreate={canCreate}
      omitFilterToolbar
    />
  );
};

export { ReplicaSetsPage, ReplicaSetsDetailsPage };
