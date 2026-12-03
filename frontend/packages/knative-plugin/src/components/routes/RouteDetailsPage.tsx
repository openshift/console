import type { FC, ComponentProps } from 'react';
import { ClipboardCopy, DescriptionList, Grid, GridItem } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { useParams, useLocation } from 'react-router';
import { useActivePerspective } from '@console/dynamic-plugin-sdk';
import { Conditions } from '@console/internal/components/conditions';
import { DetailsPage } from '@console/internal/components/factory';
import {
  DetailsItem,
  ExternalLinkWithCopy,
  navFactory,
  ResourceSummary,
  SectionHeading,
} from '@console/internal/components/utils';
import type { RouteKind } from '@console/internal/module/k8s';
import PaneBody from '@console/shared/src/components/layout/PaneBody';
import { useTabbedTableBreadcrumbsFor } from '@console/shared/src/hooks/useTabbedTableBreadcrumb';
import { PRIVATE_KNATIVE_SERVING_LABEL } from '../../const';
import { serverlessTab } from '../../utils/serverless-tab-utils';

const RouteDetails: FC<RoutesDetailsProps> = ({ obj: route }) => {
  const { t } = useTranslation('knative-plugin');
  const isPrivateKSVC =
    route?.metadata?.labels?.[PRIVATE_KNATIVE_SERVING_LABEL] === 'cluster-local';
  return (
    <>
      <PaneBody>
        <SectionHeading text={t('Route details')} />
        <Grid hasGutter>
          <GridItem sm={6}>
            <ResourceSummary resource={route} />
          </GridItem>
          <GridItem sm={6}>
            <DescriptionList>
              <DetailsItem label={t('Location')} obj={route} path="status.url" hideEmpty>
                {isPrivateKSVC ? (
                  <ClipboardCopy isReadOnly hoverTip="Copy" clickTip="Copied">
                    {route?.status?.url}
                  </ClipboardCopy>
                ) : (
                  <ExternalLinkWithCopy
                    href={route?.status?.url}
                    text={route?.status?.url}
                    displayBlock
                  />
                )}
              </DetailsItem>
            </DescriptionList>
          </GridItem>
        </Grid>
      </PaneBody>
      <PaneBody>
        <SectionHeading text={t('Conditions')} />
        <Conditions conditions={route?.status?.conditions} />
      </PaneBody>
    </>
  );
};

const RouteDetailsPage: FC<ComponentProps<typeof DetailsPage>> = (props) => {
  const { kindObj } = props;
  const params = useParams();
  const location = useLocation();
  const isAdminPerspective = useActivePerspective()[0] === 'admin';
  const pages = [navFactory.details(RouteDetails), navFactory.editYaml()];
  const breadcrumbs = useTabbedTableBreadcrumbsFor(
    kindObj,
    location,
    params,
    'serving',
    serverlessTab(kindObj.kind),
    undefined,
    isAdminPerspective,
  );

  return <DetailsPage {...props} breadcrumbsFor={() => breadcrumbs} pages={pages} />;
};

export default RouteDetailsPage;

type RoutesDetailsProps = {
  obj: RouteKind;
};
