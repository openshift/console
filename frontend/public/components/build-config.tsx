import type { FC, ReactNode } from 'react';
import { useCallback, useMemo, Suspense } from 'react';
import { Grid, GridItem } from '@patternfly/react-core';
import { DataViewCheckboxFilter } from '@patternfly/react-data-view';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { ConsoleDataView } from '@console/app/src/components/data-view/ConsoleDataView';
import type {
  ConsoleDataViewColumn,
  GetDataViewRows,
  ResourceFilters,
} from '@console/dynamic-plugin-sdk/src/extensions/console-types';
import { getGroupVersionKindForModel } from '@console/dynamic-plugin-sdk/src/utils/k8s/k8s-ref';
import { LazyActionMenu } from '@console/shared/src/components/actions/LazyActionMenu';
import { ActionMenuVariant } from '@console/shared/src/components/actions/types';
import { Timestamp } from '@console/shared/src/components/datetime/Timestamp';
import { DocumentTitle } from '@console/shared/src/components/document-title/DocumentTitle';
import PaneBody from '@console/shared/src/components/layout/PaneBody';
import { Status } from '@console/shared/src/components/status/Status';
import { DASH } from '@console/shared/src/constants/ui';
import { BuildModel, BuildConfigModel } from '../models';
import type { K8sModel, K8sResourceKind, K8sResourceKindReference } from '../module/k8s';
import { referenceForModel } from '../module/k8s';
import { BuildsPage, BuildEnvironmentComponent, PipelineBuildStrategyAlert } from './build';
import { ResourceEventStream } from './events';
import { DetailsPage } from './factory/details';
import type { DetailsPageProps } from './factory/details';
import { ListPage } from './factory/list-page';
import { sorts } from './factory/table';
import { sortResourceByValue } from './factory/Table/sort';
import { BuildHooks } from './utils/build-hooks';
import { BuildStrategy } from './utils/build-strategy';
import { BuildStrategyType, displayDurationInWords } from './utils/build-utils';
import { ResourceSummary } from './utils/details-page';
import { SectionHeading } from './utils/headings';
import { navFactory } from './utils/horizontal-nav';
import { useK8sWatchResource } from './utils/k8s-watch-hook';
import { ResourceLink } from './utils/resource-link';
import { LoadingBox } from './utils/status-box';
import { WebhookTriggers } from './utils/webhooks';

const BuildConfigsReference: K8sResourceKindReference = referenceForModel(BuildConfigModel);

const BuildConfigsDetails: FC<BuildConfigsDetailsProps> = ({ obj: buildConfig }) => {
  const hasPipeline = buildConfig.spec.strategy.type === BuildStrategyType.JenkinsPipeline;
  const { t } = useTranslation('public');
  return (
    <>
      <PaneBody>
        {hasPipeline && <PipelineBuildStrategyAlert obj={buildConfig} />}
        <SectionHeading text={t('BuildConfig details')} />
        <Grid hasGutter>
          <GridItem sm={6}>
            <ResourceSummary resource={buildConfig} />
          </GridItem>
          <GridItem sm={6}>
            <BuildStrategy resource={buildConfig} />
          </GridItem>
        </Grid>
      </PaneBody>
      <WebhookTriggers resource={buildConfig} />
      <BuildHooks resource={buildConfig} />
    </>
  );
};

const BuildsTabPage = ({ obj: buildConfig }) => (
  <BuildsPage
    namespace={buildConfig.metadata.namespace}
    showTitle={false}
    selector={{ 'openshift.io/build-config.name': buildConfig.metadata.name }}
  />
);

const pages = [
  navFactory.details(BuildConfigsDetails),
  navFactory.editYaml(),
  navFactory.builds(BuildsTabPage),
  navFactory.envEditor(BuildEnvironmentComponent),
  navFactory.events(ResourceEventStream),
];

const getLatestBuild = (builds) =>
  builds.reduce((latestBuild, currentBuild) => {
    const latestBuildTime = new Date(latestBuild?.metadata?.creationTimestamp).getTime();
    const currentBuildTime = new Date(currentBuild.metadata.creationTimestamp).getTime();

    return currentBuildTime > latestBuildTime ? currentBuild : latestBuild;
  }, builds[0]);

export const BuildConfigsDetailsPage: FC<DetailsPageProps> = (props) => {
  const buildModel = referenceForModel(BuildModel);
  const [builds, buildsLoaded, buildsLoadError] = useK8sWatchResource<K8sResourceKind[]>({
    kind: buildModel,
    namespace: props.namespace,
    selector: {
      matchLabels: {
        'openshift.io/build-config.name': props.name,
      },
    },
    isList: true,
  });
  const latestBuild = buildsLoaded && !buildsLoadError ? getLatestBuild(builds) : null;
  return (
    <DetailsPage
      {...props}
      kind={BuildConfigsReference}
      customActionMenu={(kindObj: K8sModel, obj: K8sResourceKind) => (
        <LazyActionMenu
          context={{ [BuildConfigsReference]: { buildConfig: obj, latestBuild } }}
          variant={ActionMenuVariant.DROPDOWN}
        />
      )}
      pages={pages}
      customData={latestBuild}
    />
  );
};
BuildConfigsDetailsPage.displayName = 'BuildConfigsDetailsPage';

const tableColumnInfo = [
  { id: 'name' },
  { id: 'namespace' },
  { id: 'lastRun' },
  { id: 'lastRunStatus' },
  { id: 'lastRunTime' },
  { id: 'lastRunDuration' },
  { id: 'actions' },
];

const getDataViewRows: GetDataViewRows<BuildConfig> = (data, columns) =>
  data.map(({ obj }) => {
    const { name, namespace } = obj.metadata;
    const latestBuild = obj?.latestBuild;

    const rowCells = {
      [tableColumnInfo[0].id]: {
        cell: (
          <ResourceLink
            groupVersionKind={getGroupVersionKindForModel(BuildConfigModel)}
            name={name}
            namespace={namespace}
          />
        ),
      },
      [tableColumnInfo[1].id]: {
        cell: <ResourceLink kind="Namespace" name={namespace} />,
      },
      [tableColumnInfo[2].id]: {
        cell: latestBuild ? (
          <ResourceLink
            groupVersionKind={getGroupVersionKindForModel(BuildModel)}
            name={latestBuild.metadata?.name}
            namespace={latestBuild.metadata?.namespace}
          />
        ) : (
          DASH
        ),
      },
      [tableColumnInfo[3].id]: {
        cell: latestBuild ? <Status status={latestBuild.status?.phase} /> : DASH,
      },
      [tableColumnInfo[4].id]: {
        cell: latestBuild ? (
          <Timestamp timestamp={latestBuild.metadata?.creationTimestamp} />
        ) : (
          DASH
        ),
      },
      [tableColumnInfo[5].id]: {
        cell: displayDurationInWords(
          latestBuild?.status?.startTimestamp,
          latestBuild?.status?.completionTimestamp,
        ),
      },
      [tableColumnInfo[6].id]: {
        cell: (
          <LazyActionMenu
            context={{ [referenceForModel(BuildConfigModel)]: { buildConfig: obj, latestBuild } }}
          />
        ),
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

const isBuildNewerThen = (newBuild: K8sResourceKind, prevBuild: K8sResourceKind | undefined) => {
  const prevCreationTime = new Date(prevBuild?.metadata?.creationTimestamp);
  const newCreationTime = new Date(newBuild?.metadata?.creationTimestamp);
  const timeDifference = newCreationTime.getTime() - prevCreationTime.getTime();
  return timeDifference > 0;
};

/** Legacy FilterToolbar ids, so old `rowFilter-*` URLs keep working. */
const BUILD_STRATEGY_FILTER_ID = 'build-strategy';
const BUILD_STATUS_FILTER_ID = 'build-run-status';

const buildStrategyFilterValues = [
  BuildStrategyType.Docker,
  BuildStrategyType.Devfile,
  BuildStrategyType.JenkinsPipeline,
  BuildStrategyType.Source,
  BuildStrategyType.Custom,
] as const;

type BuildConfigFilters = ResourceFilters & {
  [BUILD_STRATEGY_FILTER_ID]: string[];
  [BUILD_STATUS_FILTER_ID]: string[];
};

const useBuildConfigDataViewFilters = () => {
  const { t } = useTranslation('public');

  const initialFilters = useMemo<BuildConfigFilters>(
    () => ({
      [BUILD_STRATEGY_FILTER_ID]: [],
      [BUILD_STATUS_FILTER_ID]: [],
    }),
    [],
  );

  const additionalFilterNodes = useMemo<ReactNode[]>(
    () => [
      <DataViewCheckboxFilter
        key={BUILD_STRATEGY_FILTER_ID}
        filterId={BUILD_STRATEGY_FILTER_ID}
        title={t('Build strategy')}
        placeholder={t('Filter by strategy')}
        options={[
          { value: BuildStrategyType.Docker, label: t('Docker') },
          { value: BuildStrategyType.Devfile, label: t('Devfile') },
          { value: BuildStrategyType.JenkinsPipeline, label: t('JenkinsPipeline') },
          { value: BuildStrategyType.Source, label: t('Source') },
          { value: BuildStrategyType.Custom, label: t('Custom') },
        ]}
      />,
      <DataViewCheckboxFilter
        key={BUILD_STATUS_FILTER_ID}
        filterId={BUILD_STATUS_FILTER_ID}
        title={t('Build status')}
        placeholder={t('Filter by status')}
        options={[
          { value: 'New', label: t('New') },
          { value: 'Pending', label: t('Pending') },
          { value: 'Running', label: t('Running') },
          { value: 'Complete', label: t('Complete') },
          { value: 'Failed', label: t('Failed') },
          { value: 'Error', label: t('Error') },
          { value: 'Cancelled', label: t('Cancelled') },
          { value: 'Unknown', label: t('Unknown') },
        ]}
      />,
    ],
    [t],
  );

  const matchesAdditionalFilters = useCallback(
    (buildConfig: BuildConfig, filters: BuildConfigFilters) => {
      const selectedStrategies = filters[BUILD_STRATEGY_FILTER_ID] ?? [];
      if (selectedStrategies.length > 0) {
        const strategy = buildConfig.spec?.strategy?.type ?? '';
        // Keep strategies outside the known set visible, matching the legacy row filter.
        const isKnownStrategy = (buildStrategyFilterValues as readonly string[]).includes(
          strategy,
        );
        if (isKnownStrategy && !selectedStrategies.includes(strategy)) {
          return false;
        }
      }

      const selectedStatuses = filters[BUILD_STATUS_FILTER_ID] ?? [];
      if (selectedStatuses.length > 0) {
        const status = buildConfig.latestBuild?.status?.phase || 'Unknown';
        if (!selectedStatuses.includes(status)) {
          return false;
        }
      }

      return true;
    },
    [],
  );

  return { initialFilters, additionalFilterNodes, matchesAdditionalFilters };
};

const useBuildConfigColumns = (): {
  columns: ConsoleDataViewColumn<BuildConfig>[];
} => {
  const { t } = useTranslation('public');

  const columns = useMemo<ConsoleDataViewColumn<BuildConfig>[]>(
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
        title: t('Last run'),
        id: tableColumnInfo[2].id,
        sort: 'latestBuild.metadata.name',
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Last run status'),
        id: tableColumnInfo[3].id,
        sort: 'latestBuild.status.phase',
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Last run time'),
        id: tableColumnInfo[4].id,
        sort: 'latestBuild.metadata.creationTimestamp',
        props: {
          modifier: 'nowrap' as const,
        },
      },
      {
        title: t('Last run duration'),
        id: tableColumnInfo[5].id,
        sort: (data, direction) => data.sort(sortResourceByValue(direction, sorts.buildDuration)),
        props: {
          modifier: 'nowrap' as const,
        },
      },
      { type: 'actions' as const, id: tableColumnInfo[6].id },
    ],
    [t],
  );

  return { columns };
};

const BuildConfigsList: FC<BuildConfigsListProps> = ({ data, loaded, ...props }) => {
  const { columns } = useBuildConfigColumns();
  const { initialFilters, additionalFilterNodes, matchesAdditionalFilters } =
    useBuildConfigDataViewFilters();
  const buildModel = referenceForModel(BuildModel);
  const BUILDCONFIG_TO_BUILD_REFERENCE_LABEL = 'openshift.io/build-config.name';
  const [builds, buildsLoaded, buildsLoadError] = useK8sWatchResource<K8sResourceKind[]>({
    kind: buildModel,
    namespace: props.namespace,
    isList: true,
  });

  const buildData = useMemo<CustomData>(
    () => ({
      builds: {
        latestByBuildName: builds.reduce<Record<string, K8sResourceKind>>((acc, build) => {
          const name = build.metadata.labels?.[BUILDCONFIG_TO_BUILD_REFERENCE_LABEL];
          if (
            !acc[`${name}-${build.metadata.namespace}`] ||
            isBuildNewerThen(build, acc[`${name}-${build.metadata.namespace}`])
          ) {
            acc[`${name}-${build.metadata.namespace}`] = build;
          }
          return acc;
        }, {}),
        loaded: buildsLoaded,
        error: buildsLoadError,
      },
    }),
    [builds, buildsLoaded, buildsLoadError],
  );

  const buildResource = data
    ? data.map((buildConfig) => ({
        ...buildConfig,
        latestBuild:
          buildData.builds.latestByBuildName[
            `${buildConfig.metadata.name}-${buildConfig.metadata.namespace}`
          ],
      }))
    : [];

  return (
    <Suspense fallback={<LoadingBox />}>
      <ConsoleDataView<BuildConfig, unknown, BuildConfigFilters>
        {...props}
        id={BuildConfigModel}
        label={BuildConfigModel.labelPlural}
        data={buildResource}
        loaded={loaded}
        columns={columns}
        getDataViewRows={getDataViewRows}
        initialFilters={initialFilters}
        additionalFilterNodes={additionalFilterNodes}
        matchesAdditionalFilters={matchesAdditionalFilters}
      />
    </Suspense>
  );
};

BuildConfigsList.displayName = 'BuildConfigsList';

export const BuildConfigsPage: FC<BuildConfigsPageProps> = (props) => {
  const { t } = useTranslation('public');
  const params = useParams();
  const namespace = props.namespace ?? params?.ns;
  const createProps = {
    to: `/k8s/ns/${namespace || 'default'}/buildconfigs/~new/form`,
  };

  return (
    <>
      <DocumentTitle>{t('BuildConfigs')}</DocumentTitle>
      <ListPage
        {...props}
        title={t('BuildConfigs')}
        kind={BuildConfigsReference}
        ListComponent={BuildConfigsList}
        canCreate={props.canCreate ?? true}
        createProps={createProps}
        filterLabel={props.filterLabel}
        omitFilterToolbar
        hideColumnManagement
      />
    </>
  );
};
BuildConfigsPage.displayName = 'BuildConfigsListPage';

type BuildConfigsListProps = {
  data: any[];
  loaded: boolean;
  namespace: string;
};

type BuildConfigsDetailsProps = {
  obj: K8sResourceKind;
};

export type BuildConfigsPageProps = {
  namespace: string;
  canCreate?: boolean;
  filterLabel?: string;
  mock?: boolean;
};

type CustomData = {
  builds: {
    latestByBuildName: Record<string, K8sResourceKind>;
    loaded: boolean;
    error: Error | undefined;
  };
};

export type BuildConfig = K8sResourceKind & {
  latestBuild?: K8sResourceKind;
};
