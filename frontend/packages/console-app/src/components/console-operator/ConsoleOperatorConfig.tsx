import type { FC, ComponentProps } from 'react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { useAccessReview } from '@console/dynamic-plugin-sdk/src';
import { breadcrumbsForGlobalConfig } from '@console/internal/components/cluster-settings/global-config';
import { DetailsForKind } from '@console/internal/components/default-resource';
import { DetailsPage } from '@console/internal/components/factory';
import { navFactory } from '@console/internal/components/utils/horizontal-nav';
import { ConsoleOperatorConfigModel } from '@console/internal/models';
import type { K8sResourceKindReference } from '@console/internal/module/k8s';
import { referenceForModel } from '@console/internal/module/k8s';
import { ConsolePluginsListPage } from './ConsolePluginsTable';

const consoleOperatorConfigReference: K8sResourceKindReference = referenceForModel(
  ConsoleOperatorConfigModel,
);

export const ConsoleOperatorConfigDetailsPage: FC<ComponentProps<typeof DetailsPage>> = (props) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation('console-app');

  // The heading shows the button only to users who can patch the Console resource.
  const [canCustomize] = useAccessReview({
    group: ConsoleOperatorConfigModel.apiGroup,
    resource: ConsoleOperatorConfigModel.plural,
    verb: 'patch',
    name: 'cluster',
  });

  const buttonActions = useMemo(
    () =>
      canCustomize
        ? [
            () => ({
              callback: () => navigate('/cluster-configuration'),
              label: t('Customize'),
            }),
          ]
        : [],
    [canCustomize, navigate, t],
  );

  const pages = [
    navFactory.details(DetailsForKind),
    navFactory.editYaml(),
    {
      href: 'console-plugins',
      // t('console-app~Console plugins')
      nameKey: 'console-app~Console plugins',
      component: ConsolePluginsListPage,
      pageData: {
        showTitle: false,
      },
    },
  ];

  return (
    <DetailsPage
      {...props}
      kind={consoleOperatorConfigReference}
      pages={pages}
      buttonActions={buttonActions}
      breadcrumbsFor={() =>
        breadcrumbsForGlobalConfig(ConsoleOperatorConfigModel.label, location.pathname)
      }
    />
  );
};
