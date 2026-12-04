import { test, expect } from '../../fixtures';
import { HelmPage } from '../../pages/helm-page';

const HELM_CHART_NAME = 'Nodejs';

test.describe('Helm View Switching and Status Filters', { tag: ['@helm', '@regression'] }, () => {
  test('switches between YAML and Form view on install page (HR-04-TC02)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    const ns = `aut-helm-view-switch-${Date.now()}`;
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Navigate to catalog and open install form', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
      await helmPage.searchAndSelectChart(HELM_CHART_NAME);
      await helmPage.clickCreateOnSidePane();
      await expect(helmPage.getFormTitle()).toHaveText('Create Helm release');
    });

    await test.step('Ensure Form view is active and visible', async () => {
      await expect(helmPage.getFormViewRadio()).toBeVisible({ timeout: 30_000 });
      if (!(await helmPage.getFormViewRadio().isChecked())) {
        await helmPage.getFormViewRadio().click();
      }
      await expect(helmPage.getFormViewRadio()).toBeChecked();
      await expect(page.getByTestId('save-changes')).toBeVisible({ timeout: 30_000 });
    });

    await test.step('Switch to YAML view', async () => {
      await helmPage.getYamlViewRadio().click();
      await expect(helmPage.getYamlViewRadio()).toBeChecked();
      await expect(helmPage.getYamlEditor()).toBeVisible({ timeout: 30_000 });
      const editorContent = await helmPage.getEditorContent();
      expect(editorContent.length).toBeGreaterThan(0);
    });

    await test.step('Switch back to Form view', async () => {
      await helmPage.getFormViewRadio().click();
      await expect(helmPage.getFormViewRadio()).toBeChecked();
      await expect(page.getByTestId('save-changes')).toBeVisible({ timeout: 30_000 });
    });

    await test.step('Cancel creation', async () => {
      await helmPage.getCancelButton().click();
    });
  });

  test('preserves data when switching between Form and YAML views (HR-04-TC03)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    const ns = `aut-helm-data-persist-${Date.now()}`;
    const releaseName = 'nodejs-persist-test';
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Navigate to catalog and open install form', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
      await helmPage.searchAndSelectChart(HELM_CHART_NAME);
      await helmPage.clickCreateOnSidePane();
      await expect(helmPage.getFormTitle()).toHaveText('Create Helm release');
    });

    await test.step('Enter a custom release name in Form view', async () => {
      await expect(helmPage.getFormViewRadio()).toBeVisible({ timeout: 30_000 });
      if (!(await helmPage.getFormViewRadio().isChecked())) {
        await helmPage.getFormViewRadio().click();
      }
      await helmPage.enterReleaseName(releaseName);
      await expect(helmPage.getReleaseNameInput()).toHaveValue(releaseName);
    });

    await test.step('Switch to YAML view and verify release name persists', async () => {
      await helmPage.getYamlViewRadio().click();
      await expect(helmPage.getYamlViewRadio()).toBeChecked();
      await expect(helmPage.getYamlEditor()).toBeVisible({ timeout: 30_000 });
      await expect(helmPage.getReleaseNameInput()).toHaveValue(releaseName);
    });

    await test.step('Switch back to Form view and verify release name persists', async () => {
      await helmPage.getFormViewRadio().click();
      await expect(helmPage.getFormViewRadio()).toBeChecked();
      await expect(page.getByTestId('save-changes')).toBeVisible({ timeout: 30_000 });
      await expect(helmPage.getReleaseNameInput()).toHaveValue(releaseName);
    });

    await test.step('Cancel creation', async () => {
      await helmPage.getCancelButton().click();
    });
  });

  test('filters helm releases by Failed status (HR-05-TC07)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    test.setTimeout(180_000);
    const ns = `aut-helm-filter-failed-${Date.now()}`;
    const releaseName = 'nodejs-filter-failed';
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Install a helm release to have data in the list', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
      await helmPage.searchAndSelectChart(HELM_CHART_NAME);
      await helmPage.clickCreateOnSidePane();
      await helmPage.enterReleaseName(releaseName);
      await helmPage.clickInstallButton();
    });

    await test.step('Navigate to Helm releases and apply Failed filter', async () => {
      await helmPage.navigateToHelmReleases(ns);
      await helmPage.filterByStatus('Failed');
    });

    await test.step('Verify Failed filter is applied in URL', async () => {
      await expect(page).toHaveURL(/[?&]status=failed(?:&|$)/);
    });

    await test.step('Verify filter persists after reload', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/[?&]status=failed(?:&|$)/);
      await expect(page.getByText('Clear filters')).toBeVisible({ timeout: 30_000 });
    });
  });

  test('filters helm releases by Other status (HR-05-TC08)', async ({
    page,
    k8sClient,
    cleanup,
  }) => {
    test.setTimeout(180_000);
    const ns = `aut-helm-filter-other-${Date.now()}`;
    const releaseName = 'nodejs-filter-other';
    await k8sClient.createNamespace(ns);
    cleanup.trackNamespace(ns);

    const helmPage = new HelmPage(page);

    await test.step('Install a helm release to have data in the list', async () => {
      await helmPage.navigateToCatalog(ns);
      await helmPage.selectHelmChartsType();
      await helmPage.searchAndSelectChart(HELM_CHART_NAME);
      await helmPage.clickCreateOnSidePane();
      await helmPage.enterReleaseName(releaseName);
      await helmPage.clickInstallButton();
    });

    await test.step('Navigate to Helm releases and apply Other filter', async () => {
      await helmPage.navigateToHelmReleases(ns);
      await helmPage.filterByStatus('Other');
    });

    await test.step('Verify Other filter is applied in URL', async () => {
      await expect(page).toHaveURL(/[?&]status=other(?:&|$)/);
    });

    await test.step('Verify filter persists after reload', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/[?&]status=other(?:&|$)/);
      await expect(page.getByText('Clear filters')).toBeVisible({ timeout: 30_000 });
    });
  });
});
