import type { Page } from '@playwright/test';
import { test, expect } from '../../../fixtures';
import { ensureDeveloperPerspective, warmupSPA } from '../../../pages/base-page';
import { testA11y } from '../../../utils/a11y';

type RouteConfig = {
  path: string;
  assertLoaded?: (page: Page) => Promise<void>;
  streaming?: boolean;
};

async function assertLoadedListPage(page: Page): Promise<void> {
  await expect(
    page.getByTestId('data-view-table').or(page.getByTestId('page-heading')).first(),
  ).toBeVisible();
}

async function assertLoadingComplete(page: Page): Promise<void> {
  await expect(page.getByTestId('loading-indicator')).toHaveCount(0);
}

const routes: RouteConfig[] = [
  {
    path: '/',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('page-heading').locator('h1')).toBeVisible();
      for (const skeleton of await page.getByTestId('skeleton-chart').all()) {
        await expect(skeleton).toBeHidden();
      }
    },
  },
  {
    path: '/k8s/cluster/clusterroles/view',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('page-heading').locator('h1')).toBeVisible();
    },
  },
  {
    path: '/k8s/cluster/nodes',
    assertLoaded: assertLoadedListPage,
  },
  {
    path: '/k8s/all-namespaces/events',
    streaming: true,
    assertLoaded: async (page) => {
      await expect(page.getByTestId('event-totals')).toBeVisible();
    },
  },
  {
    path: '/k8s/all-namespaces/import',
    assertLoaded: async (page) => {
      await expect(page.getByRole('textbox')).toBeVisible();
    },
  },
  {
    path: '/api-explorer',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('data-view-table')).toBeVisible();
    },
  },
  {
    path: '/api-resource/ns/default/core~v1~Pod',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('page-heading')).toBeVisible();
    },
  },
  {
    path: '/api-resource/ns/default/core~v1~Pod/schema',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('resource-sidebar-item').first()).toBeVisible();
    },
  },
  {
    path: '/api-resource/ns/default/core~v1~Pod/instances',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('api-explorer-resource-title')).toContainText('Pod');
    },
  },
  {
    path: '/api-resource/ns/default/core~v1~Pod/access',
    assertLoaded: async (page) => {
      await expect(page.locator('[data-ouia-component-type$="TableRow"]').first()).toBeVisible();
    },
  },
  {
    path: '/k8s/cluster/user.openshift.io~v1~User',
  },
  {
    path: '/k8s/all-namespaces/monitoring.coreos.com~v1~Alertmanager',
    assertLoaded: assertLoadedListPage,
  },
  {
    path: '/k8s/ns/openshift-monitoring/monitoring.coreos.com~v1~Alertmanager/main',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('resource-title')).toBeVisible();
    },
  },
  {
    path: '/settings/cluster',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('cluster-version')).toBeVisible();
    },
  },
  {
    path: '/search/all-namespaces?kind=config.openshift.io~v1~Console',
    assertLoaded: assertLoadedListPage,
  },
];

// Routes that require a standalone control plane: the MCO and the machine
// API (HyperShift removes the MachineAPI capability from guests and manages
// their compute through NodePools) do not run on hosted clusters, so these
// APIs are absent. The platform monitoring stack does run on guests.
const standaloneRoutes: RouteConfig[] = [
  {
    path: '/k8s/ns/openshift-machine-api/machine.openshift.io~v1beta1~Machine',
    assertLoaded: assertLoadedListPage,
  },
  {
    path: '/k8s/cluster/machine.openshift.io~v1~ControlPlaneMachineSet',
    assertLoaded: assertLoadedListPage,
  },
  {
    path: '/k8s/ns/openshift-machine-api/machine.openshift.io~v1beta1~MachineSet',
    assertLoaded: assertLoadedListPage,
  },
  {
    path: '/k8s/ns/openshift-machine-api/autoscaling.openshift.io~v1beta1~MachineAutoscaler',
    assertLoaded: async (page) => {
      await expect(page.getByTestId('empty-box-body')).toBeVisible();
    },
  },
  {
    path: '/k8s/ns/openshift-machine-api/machine.openshift.io~v1beta1~MachineHealthCheck',
    assertLoaded: assertLoadedListPage,
  },
  {
    path: '/k8s/cluster/machineconfiguration.openshift.io~v1~MachineConfig',
    assertLoaded: assertLoadedListPage,
  },
  {
    path: '/k8s/cluster/machineconfiguration.openshift.io~v1~MachineConfigPool',
    assertLoaded: assertLoadedListPage,
  },
];

function routeTests(routeList: RouteConfig[]): void {
  for (const route of routeList) {
    test(`successfully displays view for route: ${route.path.replace(/\//g, ' ')}`, async ({
      page,
    }) => {
      await page.goto(route.path, { timeout: 90_000 });
      const expectedPath = route.path.split('?')[0];
      await expect(page).toHaveURL((url) => url.pathname === expectedPath);
      if (!route.streaming) {
        await assertLoadingComplete(page);
      }
      await expect(page.getByTestId('error-page')).not.toBeAttached();

      if (route.assertLoaded) {
        await route.assertLoaded(page);
      }

      await testA11y(page, `route ${route.path.replace(/\//g, ' ')}`);
    });
  }
}

test.describe('Visiting other routes', { tag: ['@admin', '@smoke'] }, () => {
  routeTests(routes);
});

test.describe(
  'Visiting standalone-only routes',
  { tag: ['@admin', '@smoke', '@standalone'] },
  () => {
    routeTests(standaloneRoutes);
  },
);

test.describe('Perspective query parameters', { tag: ['@admin'] }, () => {
  let patchedPerspectives = false;

  test.afterAll(async ({ k8sClient }) => {
    if (patchedPerspectives) {
      await k8sClient.customObjectsApi
        .patchClusterCustomObject({
          group: 'operator.openshift.io',
          version: 'v1',
          plural: 'consoles',
          name: 'cluster',
          body: [{ op: 'remove', path: '/spec/customization/perspectives' }],
        })
        .catch(() => {});
    }
  });

  test('Developer query parameter switches to Developer perspective', async ({
    page,
    k8sClient,
  }) => {
    await test.step('Ensure Developer perspective is available', async () => {
      await warmupSPA(page);
      if (await ensureDeveloperPerspective(page, k8sClient)) {
        patchedPerspectives = true;
      }
    });

    await test.step('Navigate with perspective=dev and verify', async () => {
      // ensureDeveloperPerspective triggers a Console pod rollout; a navigation
      // may still hit a pod that does not know the dev perspective yet and
      // ignores the query parameter. Retry so a later attempt hits a restarted pod.
      await expect(async () => {
        await page.goto('/topology/all-namespaces?view=graph&perspective=dev');
        await expect(page.getByTestId('perspective-switcher-toggle')).toContainText('Developer', {
          timeout: 10_000,
        });
      }).toPass({ timeout: 120_000 });
    });
  });

  test('Administrator query parameter switches to Administrator perspective', async ({
    page,
    k8sClient,
  }) => {
    await test.step('Switch to Developer perspective first', async () => {
      await warmupSPA(page);
      if (await ensureDeveloperPerspective(page, k8sClient)) {
        patchedPerspectives = true;
      }

      // ensureDeveloperPerspective triggers a Console pod rollout; a navigation
      // may still hit a pod that does not know the dev perspective yet and
      // ignores the query parameter. Retry so a later attempt hits a restarted pod.
      await expect(async () => {
        await page.goto('/topology/all-namespaces?view=graph&perspective=dev');
        await expect(page.getByTestId('perspective-switcher-toggle')).toContainText('Developer', {
          timeout: 10_000,
        });
      }).toPass({ timeout: 120_000 });
    });

    await test.step('Navigate with perspective=admin and verify', async () => {
      await expect(async () => {
        await page.goto('/dashboards?perspective=admin');
        await expect(page.getByTestId('perspective-switcher-toggle')).toContainText(
          'Core platform',
          {
            timeout: 10_000,
          },
        );
      }).toPass({ timeout: 120_000 });
    });
  });
});
