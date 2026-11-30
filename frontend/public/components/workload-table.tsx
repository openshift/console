import type { FC } from 'react';
import { useMemo } from 'react';
import { css } from '@patternfly/react-styles';
import { sortable } from '@patternfly/react-table';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  actionsCellProps,
  getLabelsColumnWidthStyleProp,
  getNameCellProps,
  nameCellProps,
} from '@console/app/src/components/data-view/ConsoleDataView';
import type {
  ConsoleDataViewColumn,
  ConsoleDataViewRow,
} from '@console/app/src/components/data-view/types';
import { useColumnWidthSettings } from '@console/app/src/components/data-view/useResizableColumnProps';
import type { K8sModel } from '@console/dynamic-plugin-sdk/src/api/common-types';
import type { RowProps } from '@console/dynamic-plugin-sdk/src/extensions/console-types';
import { selectorToString } from '@console/dynamic-plugin-sdk/src/utils/k8s';
import { getGroupVersionKindForModel } from '@console/dynamic-plugin-sdk/src/utils/k8s/k8s-ref';
import {
  LazyActionMenu,
  KEBAB_COLUMN_CLASS,
} from '@console/shared/src/components/actions/LazyActionMenu';
import { DASH } from '@console/shared/src/constants/ui';
import type { K8sResourceKind } from '../module/k8s';
import { referenceForModel } from '../module/k8s';
import { sortResourceByValue } from './factory/Table/sort';
import { LabelList } from './utils/label-list';
import { ResourceLink, resourcePath } from './utils/resource-link';
import { Selector } from './utils/selector';

const tableColumnClasses = [
  '',
  '',
  css('pf-m-hidden', 'pf-m-visible-on-sm', 'pf-v6-u-w-16-on-lg'),
  css('pf-m-hidden', 'pf-m-visible-on-lg'),
  css('pf-m-hidden', 'pf-m-visible-on-lg'),
  KEBAB_COLUMN_CLASS,
];

export const WorkloadTableHeader = () => [
  {
    title: i18next.t('public~Name'),
    sortField: 'metadata.name',
    transforms: [sortable],
    props: { className: tableColumnClasses[0] },
  },
  {
    title: i18next.t('public~Namespace'),
    sortField: 'metadata.namespace',
    transforms: [sortable],
    props: { className: tableColumnClasses[1] },
    id: 'namespace',
  },
  {
    title: i18next.t('public~Status'),
    sortFunc: 'numReplicas',
    transforms: [sortable],
    props: { className: tableColumnClasses[2] },
  },
  {
    title: i18next.t('public~Labels'),
    sortField: 'metadata.labels',
    transforms: [sortable],
    props: { className: tableColumnClasses[3] },
  },
  {
    title: i18next.t('public~Pod selector'),
    sortFunc: 'selectorSort',
    transforms: [sortable],
    props: { className: tableColumnClasses[4] },
  },
  {
    title: '',
    props: { className: tableColumnClasses[5] },
  },
];
WorkloadTableHeader.displayName = 'WorkloadTableHeader';

const tableColumnInfo = [
  { id: 'name' },
  { id: 'namespace' },
  { id: 'status' },
  { id: 'labels' },
  { id: 'selector' },
  { id: '' },
];

export const ReplicasCount: FC<ReplicasCountProps> = ({ obj, kind }) => {
  const { t } = useTranslation('public');

  // DaemonSets use different status fields than Deployments
  const isDaemonSet = kind?.includes('DaemonSet');
  const statusReplicas = isDaemonSet
    ? (obj.status?.currentNumberScheduled ?? 0)
    : (obj.status?.replicas ?? 0);
  const specReplicas = isDaemonSet
    ? (obj.status?.desiredNumberScheduled ?? 0)
    : (obj.spec?.replicas ?? 0);

  return (
    <Link to={`${resourcePath(kind, obj.metadata.name, obj.metadata.namespace)}/pods`} title="pods">
      {t('{{statusReplicas}} of {{specReplicas}} pods', {
        statusReplicas,
        specReplicas,
      })}
    </Link>
  );
};

export const getWorkloadDataViewRows = <T extends K8sResourceKind>(
  data: RowProps<T, any>[],
  columns: ConsoleDataViewColumn<T>[],
  model: K8sModel,
): ConsoleDataViewRow[] =>
  data.map(({ obj }) => {
    const { name, namespace } = obj.metadata;
    const resourceKind = referenceForModel(model);
    const context = { [resourceKind]: obj };

    const rowCells = {
      [tableColumnInfo[0].id]: {
        cell: (
          <span className="co-resource-item">
            <ResourceLink
              groupVersionKind={getGroupVersionKindForModel(model)}
              name={name}
              namespace={namespace}
            />
          </span>
        ),
        props: getNameCellProps(name),
      },
      [tableColumnInfo[1].id]: {
        cell: <ResourceLink kind="Namespace" name={namespace} />,
      },
      [tableColumnInfo[2].id]: {
        cell: <ReplicasCount obj={obj} kind={resourceKind} />,
      },
      [tableColumnInfo[3].id]: {
        cell: <LabelList kind={resourceKind} labels={obj.metadata.labels} />,
      },
      [tableColumnInfo[4].id]: {
        cell: <Selector selector={obj.spec.selector} namespace={obj.metadata.namespace} />,
      },
      [tableColumnInfo[5].id]: {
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

export const useWorkloadColumns = <T extends K8sResourceKind>(
  model: K8sModel,
): { columns: ConsoleDataViewColumn<T>[]; resetAllColumnWidths: () => void } => {
  const { t } = useTranslation('public');
  const { getResizableProps, getWidth, resetAllColumnWidths } = useColumnWidthSettings(model);

  const columns = useMemo<ConsoleDataViewColumn<T>[]>(
    () => [
      {
        title: t('Name'),
        id: tableColumnInfo[0].id,
        sort: 'metadata.name',
        resizableProps: getResizableProps(tableColumnInfo[0].id),
        props: {
          ...nameCellProps,
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Namespace'),
        id: tableColumnInfo[1].id,
        sort: 'metadata.namespace',
        resizableProps: getResizableProps(tableColumnInfo[1].id),
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Status'),
        id: tableColumnInfo[2].id,
        sort: 'status.replicas',
        resizableProps: getResizableProps(tableColumnInfo[2].id),
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Labels'),
        id: tableColumnInfo[3].id,
        sort: 'metadata.labels',
        resizableProps: getResizableProps(tableColumnInfo[3].id),
        props: {
          modifier: 'nowrap' as const,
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
        resizableProps: getResizableProps(tableColumnInfo[4].id),
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: '',
        id: tableColumnInfo[5].id,
        props: {
          ...actionsCellProps,
        },
      },
    ],
    [t, getResizableProps, getWidth],
  );

  return { columns, resetAllColumnWidths };
};

type ReplicasCountProps = {
  obj: K8sResourceKind;
  kind: string;
};
