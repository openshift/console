import { test, expect } from '../../fixtures';
import { HelmPage } from '../../pages/helm-page';

const HELM_CHART_NAME = 'Nodejs';

test.describe('Helm Catalog Filters and Certification', { tag: ['@helm', '@regression'] }, () => {
  test('shows catalog page elements when Helm Charts type is selected (HR-06-TC02)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    const ns = `aut-helm-catalog-elems-${Date.now()}`;
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Navigate to catalog and select Helm Charts type', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
    });

    await test.step('Verify Helm chart cards are visible', async () => {
      await expect(helmPage.getChartTiles().first()).toBeVisible({ timeout: 30_000 });
      const count = await helmPage.getChartTiles().count();
      expect(count).toBeGreaterThan(0);
    });

    await test.step('Verify filter keyword field is visible', async () => {
      await expect(page.getByPlaceholder('Filter by keyword...')).toBeVisible();
    });
  });

  test('installs Helm Chart from catalog using YAML view (HR-06-TC03)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    test.setTimeout(180_000);
    const ns = `aut-helm-yaml-install-${Date.now()}`;
    const releaseName = 'nodejs-yaml-install';
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Navigate to catalog and select chart', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
      await helmPage.searchAndSelectChart(HELM_CHART_NAME);
      await helmPage.clickCreateOnSidePane();
    });

    await test.step('Switch to YAML view', async () => {
      await helmPage.getYamlViewRadio().click();
      await expect(helmPage.getYamlEditor()).toBeVisible({ timeout: 30_000 });
    });

    await test.step('Set release name and install', async () => {
      await helmPage.enterReleaseName(releaseName);
      await helmPage.clickInstallButton();
    });

    await test.step('Verify release exists in helm releases list', async () => {
      await helmPage.navigateToHelmReleases(ns);
      await helmPage.searchByName(releaseName);
      await expect(helmPage.getTable()).toBeVisible({ timeout: 30_000 });
    });
  });

  test('shows providerType filter sources when available (HR-06-TC08, HR-06-TC09)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    const ns = `aut-helm-cert-filter-${Date.now()}`;
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Navigate to Helm Charts catalog', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
      await expect(helmPage.getChartTiles().first()).toBeVisible({ timeout: 30_000 });
    });

    await test.step('Check for Source filter group with Partner label', async () => {
      const sourceHeading = page.getByText('Source', { exact: true });
      const hasSourceFilter = await sourceHeading.isVisible();
      test.skip(
        !hasSourceFilter,
        'Source filter group not available — no chart repos with providerType annotations on this cluster',
      );
      const partnerLabel = page.getByText('Partner', { exact: false });
      const hasPartnerCharts = await partnerLabel.isVisible();
      test.skip(!hasPartnerCharts, 'No Partner charts available on this cluster');
    });

    await test.step('Verify providerType filter group renders correctly (HR-06-TC08)', async () => {
      await expect(helmPage.getCatalogFilterGroup('providerType')).toBeVisible();
    });

    await test.step('Apply Partner filter and verify only partner charts shown (HR-06-TC09)', async () => {
      const partnerFilter = helmPage.getCatalogFilterItem('providerType', 'partner');
      await expect(partnerFilter).toBeVisible({ timeout: 10_000 });
      await partnerFilter.click();
      await expect(helmPage.getChartTiles().first()).toBeVisible({ timeout: 30_000 });

      const tiles = helmPage.getChartTiles();
      const tileCount = await tiles.count();
      expect(tileCount).toBeGreaterThan(0);

      for (let i = 0; i < tileCount; i++) {
        await expect(tiles.nth(i).locator('img[alt="Certified"]')).toBeVisible();
      }
    });
  });

  test('shows certified badge on partner charts in catalog and side panel (HR-06-TC10, HR-06-TC11)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    const ns = `aut-helm-cert-badge-${Date.now()}`;
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Navigate to Helm Charts catalog and filter by Partner', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
      await expect(helmPage.getChartTiles().first()).toBeVisible({ timeout: 30_000 });

      const partnerLabel = page.getByText('Partner', { exact: false });
      const hasPartnerCharts = await partnerLabel.isVisible();
      test.skip(
        !hasPartnerCharts,
        'No partner charts available — no chart repos with providerType annotations on this cluster',
      );

      const partnerFilter = helmPage.getCatalogFilterItem('providerType', 'partner');
      await expect(partnerFilter).toBeVisible({ timeout: 10_000 });
      await partnerFilter.click();
      await expect(helmPage.getChartTiles().first()).toBeVisible({ timeout: 30_000 });
    });

    await test.step('Verify certified badge on partner chart tiles (HR-06-TC10)', async () => {
      const certifiedBadge = helmPage.getCertifiedBadge();
      await expect(certifiedBadge.first()).toBeVisible({ timeout: 10_000 });
    });

    await test.step('Click certified chart and verify badge in side panel (HR-06-TC11)', async () => {
      const certifiedBadge = helmPage.getCertifiedBadge().first();
      const chartTile = certifiedBadge.locator('xpath=ancestor::*[@data-test]').first();
      await chartTile.click();

      const sidePane = helmPage.getCatalogSidePane();
      await expect(sidePane).toBeVisible({ timeout: 30_000 });
      await expect(sidePane.locator('img[alt="Certified"]')).toBeVisible();
    });
  });

  test('shows chart version compatibility in dropdown (HR-02-TC02, HR-02-TC03)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    const ns = `aut-helm-compat-ver-${Date.now()}`;
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Navigate to catalog and select chart', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
      await helmPage.searchAndSelectChart(HELM_CHART_NAME);
      await helmPage.clickCreateOnSidePane();
    });

    await test.step('Verify chart version dropdown is visible and has versions (HR-02-TC03)', async () => {
      await expect(helmPage.getFormTitle()).toHaveText('Create Helm release');
      const versionDropdown = helmPage.getChartVersionDropdown();
      await expect(versionDropdown).toBeVisible();
    });

    await test.step('Open version dropdown and verify versions are listed', async () => {
      await helmPage.getChartVersionDropdown().click();
      const versionItems = page.getByTestId('console-select-item');
      await expect(versionItems.first()).toBeVisible({ timeout: 10_000 });
      const count = await versionItems.count();
      expect(count).toBeGreaterThan(0);
      await page.keyboard.press('Escape');
    });

    await test.step('Cancel creation', async () => {
      await helmPage.getCancelButton().click();
    });
  });
});
