import type { FC } from 'react';
import type { DetailsPageProps } from '@console/internal/components/factory';
import { DetailsPage } from '@console/internal/components/factory';
import type { Page } from '@console/internal/components/utils';
import { navFactory } from '@console/internal/components/utils';
import { useBuildModel, useShipwrightBreadcrumbsFor } from '../../utils';
import BuildDetailsTab from './BuildDetailsTab';
import BuildEventsTab from './BuildEventsTab';
import BuildRunsTab from './BuildRunsTab';

const BuildDetailsPage: FC<DetailsPageProps> = (props) => {
  const model = useBuildModel();
  const breadcrumbs = useShipwrightBreadcrumbsFor(model);

  const pages: Page[] = [
    navFactory.details(BuildDetailsTab),
    navFactory.editYaml(),
    {
      href: 'buildruns',
      // t('shipwright-plugin~BuildRuns')
      nameKey: 'shipwright-plugin~BuildRuns',
      component: BuildRunsTab,
    },
    navFactory.events(BuildEventsTab),
  ];

  return <DetailsPage {...props} pages={pages} breadcrumbsFor={() => breadcrumbs} />;
};

export default BuildDetailsPage;
