import type { ComponentProps, FC } from 'react';
import { useParams, useLocation } from 'react-router';
import { useActivePerspective } from '@console/dynamic-plugin-sdk';
import { DetailsPage } from '@console/internal/components/factory';
import { navFactory } from '@console/internal/components/utils';
import { useTabbedTableBreadcrumbsFor } from '@console/shared/src/hooks/useTabbedTableBreadcrumb';
import { serverlessTab } from '../../../utils/serverless-tab-utils';
import SubscriptionDetails from './SubscriptionDetails';

const SubscriptionDetailsPage: FC<ComponentProps<typeof DetailsPage>> = (props) => {
  const { kindObj } = props;
  const params = useParams();
  const location = useLocation();
  const isAdminPerspective = useActivePerspective()[0] === 'admin';
  const pages = [navFactory.details(SubscriptionDetails), navFactory.editYaml()];
  const breadcrumbs = useTabbedTableBreadcrumbsFor(
    kindObj,
    location,
    params,
    'eventing',
    serverlessTab(kindObj.kind),
    undefined,
    isAdminPerspective,
  );

  return <DetailsPage {...props} breadcrumbsFor={() => breadcrumbs} pages={pages} />;
};

export default SubscriptionDetailsPage;
