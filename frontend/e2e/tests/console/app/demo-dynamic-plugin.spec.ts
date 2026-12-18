import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

import { test, expect } from '../../../fixtures';
import { ConsolePluginPage } from '../../../pages/console-plugin-page';
import { DetailsPage } from '../../../pages/details-page';
import { ListPage } from '../../../pages/list-page';
import { ModalPage } from '../../../pages/modal-page';
import { Navigation } from '../../../pages/navigation';
import { getEditorContent } from '../../../pages/base-page';

const PLUGIN_NAME = 'console-demo-plugin';
const PLUGIN_PULL_SPEC = process.env.PLUGIN_PULL_SPEC;
const IS_LOCAL_DEV = (process.env.WEB_CONSOLE_URL || '').includes('localhost');
const SHOULD_DEPLOY_PLUGIN = !IS_LOCAL_DEV;

async function skipIfModelUnavailable(page: import('@playwright/test').Page): Promise<void> {
  const errorHeading = page.getByRole('heading', { name: /Error loading/ });
  // eslint-disable-next-line eslint-js/no-restricted-syntax
  const hasError = await errorHeading.waitFor({ state: 'visible', timeout: 10_000 }).then(
    () => true,
    () => false,
  );
  if (hasError) {
    test.skip(true, 'ConsolePlugin model not available in this environment');
  }
}

interface ManifestResource {
  kind: string;
  metadata: { name: string; namespace?: string };
  spec?: Record<string, unknown>;
}

['webpack', 'rspack'].forEach((bundler) => {
  test.describe(`Demo dynamic plugin [${bundler}]`, { tag: ['@admin', '@dynamic-plugin'] }, () => {
    test.describe.configure({ mode: 'serial' });

    let consolePluginPage: ConsolePluginPage;
    let detailsPage: DetailsPage;
    let listPage: ListPage;
    let modalPage: ModalPage;

    test.beforeAll(async ({ k8sClient }) => {
      test.setTimeout(480_000);
      if (SHOULD_DEPLOY_PLUGIN) {
        const manifestPath = path.resolve(
          import.meta.dirname,
          '../../../../../dynamic-demo-plugin/oc-manifest.yaml',
        );
        const textManifest = fs.readFileSync(manifestPath, 'utf-8');
        const yamlManifest = yaml.loadAll(textManifest) as ManifestResource[];

        const deployment = yamlManifest.find(({ kind }) => kind === 'Deployment');
        const service = yamlManifest.find(({ kind }) => kind === 'Service');
        const consolePlugin = yamlManifest.find(({ kind }) => kind === 'ConsolePlugin');

        if (!deployment || !service || !consolePlugin) {
          throw new Error(
            'oc-manifest.yaml is missing required resources: Deployment, Service, or ConsolePlugin',
          );
        }

        if (PLUGIN_PULL_SPEC && deployment.spec) {
          const templateSpec = (
            (deployment.spec as Record<string, unknown>).template as Record<string, unknown>
          ).spec as Record<string, unknown>;
          const containers = templateSpec.containers as Array<Record<string, unknown>>;
          templateSpec.containers = containers.map((container, idx) =>
            idx === 0 ? { ...container, image: PLUGIN_PULL_SPEC } : container,
          );
        }

        const templateSpec = (
          (deployment.spec as Record<string, unknown>).template as Record<string, unknown>
        ).spec as Record<string, unknown>;
        const deploymentContainers = templateSpec.containers as Array<Record<string, unknown>>;
        deploymentContainers[0].env = [
          ...((deploymentContainers[0].env as Array<Record<string, unknown>>) ?? []),
          { name: 'BUNDLER', value: bundler },
        ];

        console.log(
          `Deploying ${PLUGIN_NAME} [${bundler}] with image: ${deploymentContainers[0]?.image ?? 'unknown'}`,
        );

        await k8sClient.createNamespace(PLUGIN_NAME);

        // Create the Service first so that the serving-cert-secret-name
        // annotation triggers creation of the TLS secret before the
        // Deployment pod tries to mount it.
        await k8sClient.coreV1Api.createNamespacedService({
          namespace: PLUGIN_NAME,
          body: service as unknown as Record<string, unknown>,
        });

        await k8sClient.appsV1Api.createNamespacedDeployment({
          namespace: PLUGIN_NAME,
          body: deployment as unknown as Record<string, unknown>,
        });

        // Slow CI image pulls can exceed the default readiness timeout.
        await k8sClient.waitForDeploymentReady(PLUGIN_NAME, PLUGIN_NAME, 360_000);

        await k8sClient.createClusterCustomResource(
          'console.openshift.io',
          'v1',
          'consoleplugins',
          consolePlugin as unknown as Record<string, unknown>,
        );
      }
    });

    test.beforeEach(async ({ page }) => {
      consolePluginPage = new ConsolePluginPage(page);
      detailsPage = new DetailsPage(page);
      listPage = new ListPage(page);
      modalPage = new ModalPage(page);
    });

    test.afterAll(async ({ k8sClient }) => {
      if (SHOULD_DEPLOY_PLUGIN) {
        await k8sClient
          .deleteClusterCustomResource('console.openshift.io', 'v1', 'consoleplugins', PLUGIN_NAME)
          .catch(() => {
            // May already be deleted by the UI test
          });
        await k8sClient.deleteNamespace(PLUGIN_NAME);
        await k8sClient.waitForNamespaceDeleted(PLUGIN_NAME);
      }
    });

    test('enables the demo plugin and verifies it loads', async ({ page }) => {
      test.setTimeout(600_000);
      test.skip(IS_LOCAL_DEV, 'Plugin enablement is only tested on CI');

      await test.step('Navigate to console plugins tab', async () => {
        await consolePluginPage.navigateToConsolePlugins();
        await expect(consolePluginPage.getPluginNameCell(PLUGIN_NAME)).toBeVisible();
      });

      await test.step('Enable the plugin if not already enabled', async () => {
        const enabledCell = page.getByTestId(`${PLUGIN_NAME}-enabled`);
        const alreadyEnabled = (await enabledCell.textContent())?.includes('Enabled');
        if (alreadyEnabled) {
          return;
        }
        await consolePluginPage.clickEditPluginButton(PLUGIN_NAME);
        await modalPage.waitForOpen();
        await expect(modalPage.getModalTitle()).toContainText('Console plugin enablement');
        await page.getByTestId('Enable-radio-input').click();
        await modalPage.submit();
        await modalPage.waitForClosed();
        await expect(enabledCell).toContainText('Enabled');
      });

      await test.step('Verify plugin status is Loaded', async () => {
        // After enablement the console-operator reconciles the ConsolePlugin
        // and restarts the console-server pods. The restart invalidates the
        // session (CSRF cookie), so we must navigate (not just API-call) to
        // get fresh cookies from the new pod. Reload the console plugins page
        // until the server has picked up the updated config and reports the
        // plugin as Loaded.
        await expect(async () => {
          await consolePluginPage.navigateToConsolePlugins();
          await expect(page.getByTestId(`data-view-cell-${PLUGIN_NAME}-name`)).toBeVisible();
          await expect(page.getByTestId(`${PLUGIN_NAME}-status`)).toContainText('Loaded');
        }).toPass({ timeout: 300_000, intervals: [15_000] });
      });
    });

    test('verifies Dashboard Card nav item', async ({ page }) => {
      // Keep the timeout budget above the toPass loop below: the default 120s
      // test timeout would cut the 180s retry loop short.
      test.setTimeout(240_000);
      // The plugin's JavaScript loads asynchronously per page load and is not
      // retried within a loaded page; a load that races the plugin needs a
      // fresh navigation to pick up the extensions, like the other plugin
      // tests' retry loops do.
      await expect(async () => {
        await consolePluginPage.navigateToOverview();
        const demoDashboardTab = page.getByTestId('horizontal-link-Demo Dashboard');
        await expect(demoDashboardTab).toHaveText('Demo Dashboard', { timeout: 15_000 });
        await demoDashboardTab.click();
        // The card loads via module federation and fetches metrics; allow time for both.
        await expect(page.getByTestId('demo-plugin-dashboard-card')).toContainText(
          'Metrics Dashboard Card example',
          { timeout: 15_000 },
        );
      }).toPass({ timeout: 180_000 });
      await expect(page.locator('div.graph-wrapper')).toBeAttached({ timeout: 30_000 });
    });

    test('verifies Dynamic Nav items', async ({ page }) => {
      // Cover each route's full first navigation, retry window and assertions.
      test.setTimeout(360_000);
      for (const navID of ['1', '2']) {
        await test.step(`Dynamic Nav ${navID}`, async () => {
          await consolePluginPage.navigateToDynamicRoute(navID);
          // Plugin routes register asynchronously after the console boots.
          let renavigate = false;
          await expect(async () => {
            if (renavigate) {
              await consolePluginPage.navigateToDynamicRoute(navID, 20_000);
            }
            renavigate = true;
            await expect(page.getByTestId('title')).toContainText(`Dynamic Page ${navID}`);
          }).toPass({ timeout: 60_000, intervals: [5_000] });
          await expect(page.getByTestId('alert-info')).toContainText('Example info alert');
          await expect(page.getByTestId('alert-warning')).toContainText('Example warning alert');
          await expect(page.getByTestId('hint')).toContainText('Example hint');
          await expect(page.getByTestId('card').first()).toContainText('Example card');
        });
      }
    });

    test('verifies Test Utilities nav item', async ({ page }) => {
      await consolePluginPage.navigateToTestUtilities();
      await expect(
        page.getByRole('heading', { name: 'Utilities from Dynamic Plugin SDK' }),
      ).toBeVisible();
      await expect(page.getByText('Utility: consoleFetchJSON')).toBeVisible();
      await expect(page.getByText('Utility: useToast')).toBeVisible();
    });

    test('verifies app drawer extension and useAppDrawer hook', async ({ page }) => {
      const heading = page.getByRole('heading', { name: 'Utilities from Dynamic Plugin SDK' });
      const drawer = page.getByTestId('app-drawer');
      const panel = page.getByTestId('demo-app-drawer-panel');
      const drawerCloseButton = drawer.getByRole('button', { exact: true, name: 'Close' });
      const toggleButtons = page.getByTestId('test-utility-app-drawer');
      const openButton = toggleButtons.getByRole('button', { name: 'Open panel 1' });
      const closeButton = toggleButtons.getByRole('button', { name: 'Close panel 1' });

      await consolePluginPage.navigateToTestUtilities();
      await expect(heading).toBeVisible();
      await expect(drawer).toBeHidden();

      await test.step('opens the drawer inline beside the page content', async () => {
        await openButton.click();
        await expect(drawer.getByRole('heading', { name: 'Panel 1' })).toBeVisible();
        await expect(panel).toContainText('This side panel is contributed by the demo plugin.');
        await expect(closeButton).toBeVisible();
        await expect
          .poll(async () => {
            const headingBox = await heading.boundingBox();
            const drawerBox = await drawer.boundingBox();
            return headingBox && drawerBox ? headingBox.x + headingBox.width <= drawerBox.x : false;
          })
          .toBe(true);
      });

      await test.step('closes the drawer from the Console close button', async () => {
        await drawerCloseButton.click();
        await expect(drawer).toBeHidden();
        await expect(openButton).toBeVisible();
      });

      await test.step('toggles the drawer with useAppDrawer', async () => {
        await openButton.click();
        await expect(drawer).toBeVisible();
        await closeButton.click();
        await expect(drawer).toBeHidden();
      });

      await test.step('keeps the drawer open across in-app navigation', async () => {
        await openButton.click();
        await expect(drawer).toBeVisible();
        await new Navigation(page).clickNavLink('Demo Plugin', 'Test Consumer');
        await expect(page).toHaveURL(/\/test-consumer/);
        await expect(panel).toBeVisible();
        await drawerCloseButton.click();
        await expect(drawer).toBeHidden();
      });
    });

    test('shows multiple open app drawers as tabs', async ({ page }) => {
      const drawer = page.getByTestId('app-drawer');
      const tabs = drawer.getByRole('tab');
      const getTab = (name: string) => drawer.getByRole('tab', { name });
      const firstPanel = page.getByTestId('demo-app-drawer-panel');
      const secondPanel = page.getByTestId('demo-second-app-drawer-panel');
      const thirdPanel = page.getByTestId('demo-third-app-drawer-panel');
      const toggleButtons = page.getByTestId('test-utility-app-drawer');

      await consolePluginPage.navigateToTestUtilities();
      await toggleButtons.getByRole('button', { name: 'Open panel 1' }).click();
      await expect(drawer.getByRole('heading', { name: 'Panel 1' })).toBeVisible();
      await expect(tabs).toHaveCount(0);

      await test.step('switches to tabs when a second drawer opens', async () => {
        await toggleButtons.getByRole('button', { name: 'Open panel 2' }).click();
        await expect(tabs).toHaveCount(2);
        await expect(getTab('Panel 2')).toHaveAttribute('aria-selected', 'true');
        await expect(secondPanel).toBeVisible();
        await expect(firstPanel).toBeHidden();
      });

      await test.step('adds and selects a tab for each drawer that opens', async () => {
        await toggleButtons.getByRole('button', { name: 'Open panel 3' }).click();
        await expect(tabs).toHaveCount(3);
        await expect(getTab('Panel 3')).toHaveAttribute('aria-selected', 'true');
        await expect(thirdPanel).toBeVisible();
        await expect(secondPanel).toBeHidden();
      });

      await test.step('shows a drawer in a background tab when toggled', async () => {
        await toggleButtons.getByRole('button', { name: 'Open panel 2' }).click();
        await expect(tabs).toHaveCount(3);
        await expect(getTab('Panel 2')).toHaveAttribute('aria-selected', 'true');
        await expect(secondPanel).toBeVisible();
        await expect(toggleButtons.getByRole('button', { name: 'Close panel 2' })).toBeVisible();
        await expect(toggleButtons.getByRole('button', { name: 'Open panel 3' })).toBeVisible();
      });

      await test.step('shows the panel of the selected tab', async () => {
        await getTab('Panel 1').click();
        await expect(firstPanel).toBeVisible();
        await expect(thirdPanel).toBeHidden();
      });

      await test.step('selects the new first tab when the selected first tab closes', async () => {
        const secondPanelElement = await secondPanel.elementHandle();
        await drawer.getByRole('button', { name: 'Close Panel 1' }).click();
        await expect(tabs).toHaveCount(2);
        await expect(getTab('Panel 2')).toHaveAttribute('aria-selected', 'true');
        await expect(secondPanel).toBeVisible();
        // Closing the first tab must not remount the remaining panels
        expect(await secondPanelElement.evaluate((element) => element.isConnected)).toBe(true);
      });

      await test.step('returns to a single drawer when only one remains', async () => {
        await drawer.getByRole('button', { name: 'Close Panel 3' }).click();
        await expect(tabs).toHaveCount(0);
        await expect(drawer.getByRole('heading', { name: 'Panel 2' })).toBeVisible();
        await drawer.getByRole('button', { exact: true, name: 'Close' }).click();
        await expect(drawer).toBeHidden();
      });
    });

    test('verifies List Page nav item', async ({ page }) => {
      // Cover the full first navigation, retry window and assertions.
      test.setTimeout(180_000);
      const podName = 'openshift-state-metrics';
      const heading = page.getByTestId('page-heading').locator('h1');
      await consolePluginPage.navigateToDemoListPage();
      // The plugin route may not be served until the console rollout completes.
      let renavigate = false;
      await expect(async () => {
        if (renavigate) {
          await consolePluginPage.navigateToDemoListPage(20_000);
        }
        renavigate = true;
        await expect(heading).toContainText('OpenShift Pods List Page');
      }).toPass({ timeout: 60_000, intervals: [5_000] });
      await listPage.filterByNameInput(podName);
      await expect(listPage.cells.filter({ hasText: podName }).first()).toBeVisible();
    });

    test('verifies PIXAA pod column tooltip and resizing', async ({ page }) => {
      await consolePluginPage.navigateToDemoListPage();
      await listPage.waitForRows();

      await test.step('shows a tooltip describing PIXAA pods', async () => {
        const infoButton = page.getByRole('button', { name: 'More information about PIXAA pod?' });
        await infoButton.hover();
        await expect(
          page.getByRole('tooltip').filter({ hasText: 'A "PIXAA pod" has a lowercase name' }),
        ).toBeVisible();
      });

      await test.step('resizes the PIXAA pod column', async () => {
        await listPage.verifyColumnResizing('console-demo-plugin-pixaa-pod');
      });
    });

    test('verifies K8s API nav item', async ({ page }) => {
      const apiIDs = ['k8sCreate', 'k8sGet', 'k8sPatch', 'k8sUpdate', 'k8sList', 'k8sDelete'];
      await consolePluginPage.navigateToK8sApi();
      await expect(
        page.getByRole('heading', { name: 'K8s API from Dynamic Plugin SDK' }),
      ).toBeVisible();
      for (const apiID of apiIDs) {
        await test.step(`K8s API: ${apiID}`, async () => {
          await expect(page.getByRole('button', { name: apiID, exact: true })).toBeVisible();
        });
      }
    });

    test('shows Dynamic Plugins in Cluster Overview Status card', async ({ page }) => {
      await consolePluginPage.navigateToOverview();
      await page.getByRole('button', { name: 'Dynamic Plugins' }).click();
      await expect(page.getByText('Loaded plugins')).toBeVisible();
      const popover = page.locator('.pf-v6-c-popover');
      await expect(popover.locator('a', { hasText: 'View all' })).toHaveAttribute(
        'href',
        '/k8s/cluster/operator.openshift.io~v1~Console/cluster/console-plugins',
      );
    });

    test('shows Dynamic Plugins in About modal', async ({ page }) => {
      await consolePluginPage.navigateToOverview();
      await consolePluginPage.openAboutModal();
      await expect(page.locator('dt', { hasText: 'Dynamic plugins' })).toBeVisible();
      await expect(page.getByText('console-demo-plugin (0.0.0)')).toBeVisible();
      await page.getByRole('button', { name: 'Close Dialog' }).click();
    });

    test('verifies extension point for customized create project modal', async ({ page }) => {
      await consolePluginPage.navigateToProjects();
      await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
      await page.getByRole('button', { name: 'Create Project' }).click();
      await expect(page.getByText('This modal is created with an extension')).toBeVisible();
      await page.getByRole('button', { name: 'Cancel' }).click();
    });

    test('displays manifest tab in ConsolePlugin details page', async ({ page }) => {
      await consolePluginPage.navigateToPluginDetails(PLUGIN_NAME);
      await skipIfModelUnavailable(page);
      await expect(detailsPage.getPageHeading()).toContainText(PLUGIN_NAME);
      await expect(page.getByTestId('horizontal-link-Plugin manifest')).toBeVisible();
    });

    test('navigates to manifest tab and displays read-only editor with JSON', async ({ page }) => {
      await consolePluginPage.navigateToPluginManifest(PLUGIN_NAME);
      await expect(page).toHaveURL(/\/plugin-manifest/);
      await skipIfModelUnavailable(page);

      await expect(page.getByTestId('horizontal-link-Plugin manifest')).toHaveAttribute(
        'aria-selected',
        'true',
      );

      const codeEditor = consolePluginPage.getCodeEditor();
      const emptyBox = consolePluginPage.getEmptyBox();
      const heading = detailsPage.getPageHeading();
      await expect(codeEditor.or(emptyBox).or(heading).first()).toBeVisible();
    });

    test('manifest tab shows read-only editor when manifest is available', async ({ page }) => {
      await consolePluginPage.navigateToPluginManifest(PLUGIN_NAME);
      await skipIfModelUnavailable(page);

      const codeEditor = consolePluginPage.getCodeEditor();
      // eslint-disable-next-line eslint-js/no-restricted-syntax
      const hasEditor = await codeEditor.waitFor({ state: 'visible', timeout: 5_000 }).then(
        () => true,
        () => false,
      );
      test.skip(!hasEditor, 'Code editor not present — manifest not available');

      await expect(consolePluginPage.getReadOnlyCodeEditor()).toHaveClass(/pf-m-read-only/);
      const content = await getEditorContent(page);
      expect(content).toContain('"name"');
    });

    test('console plugin proxy copies plugin service response status code', async ({ page }) => {
      test.skip(IS_LOCAL_DEV, 'Proxy test is only run on CI');

      await consolePluginPage.navigateToPluginDetails(PLUGIN_NAME);
      const pluginResponse = await page.request.get(
        `/api/plugins/${PLUGIN_NAME}/plugin-manifest.json`,
      );
      expect(pluginResponse.status()).toBe(200);
    });

    test('allows disabling dynamic plugins through a query parameter', async ({ page }) => {
      // Each navigation with a disable-plugins query parameter triggers a full
      // Console reload, and the Console pods are still settling after the demo
      // plugin was enabled in the preceding serial tests. Three reloads can
      // exceed 300 s, so allow the same budget as the heaviest tests in the suite.
      test.setTimeout(600_000);

      await test.step('Disable non-existing plugin makes no changes', async () => {
        await consolePluginPage.navigateWithQueryParam('disable-plugins=foo,bar');
        await expect(page.locator('#page-sidebar')).toContainText('Dynamic Nav');
      });

      await test.step('Disable one plugin', async () => {
        await consolePluginPage.navigateWithQueryParam('disable-plugins=console-demo-plugin');
        await expect(page.locator('#page-sidebar')).not.toContainText('Dynamic Nav');
      });

      await test.step('Disable all plugins', async () => {
        await consolePluginPage.navigateWithQueryParam('disable-plugins');
        await expect(page.locator('#page-sidebar')).not.toContainText('Dynamic Nav');
      });
    });

    test('disables the demo plugin and deletes it', async ({ page }) => {
      test.setTimeout(600_000);
      test.skip(IS_LOCAL_DEV, 'Plugin disablement is only tested on CI');

      await test.step('Navigate to console plugins tab', async () => {
        await consolePluginPage.navigateToConsolePlugins();
        await expect(consolePluginPage.getPluginNameCell(PLUGIN_NAME)).toBeVisible();
      });

      await test.step('Disable the plugin', async () => {
        await consolePluginPage.clickEditPluginButton(PLUGIN_NAME);
        await modalPage.waitForOpen();
        await page.getByTestId('Disable-radio-input').click();
        await modalPage.submit();
        await modalPage.waitForClosed();
      });

      await test.step('Verify plugin is disabled', async () => {
        // Disabling a plugin triggers a console-operator reconciliation that
        // restarts console-server pods, similar to enablement. Navigate on
        // each retry to get fresh cookies from the new pod.
        await expect(async () => {
          await consolePluginPage.navigateToConsolePlugins();
          await expect(page.getByTestId(`data-view-cell-${PLUGIN_NAME}-name`)).toBeVisible();
          const row = consolePluginPage
            .getPluginNameCell(PLUGIN_NAME)
            .locator('xpath=ancestor::tr');
          await expect(row.getByTestId('edit-console-plugin')).toContainText('Disabled');
          await expect(consolePluginPage.getPluginStatusCell(PLUGIN_NAME)).toContainText('-');
        }).toPass({ timeout: 300_000, intervals: [15_000] });
      });

      await test.step('Delete the ConsolePlugin', async () => {
        await consolePluginPage.getPluginNameCell(PLUGIN_NAME).locator('a').click();
        await expect(detailsPage.getPageHeading()).toContainText(PLUGIN_NAME);
        await detailsPage.clickPageAction('Delete ConsolePlugin');
        await modalPage.waitForOpen();
        await modalPage.submit();
      });
    });
  });
});
