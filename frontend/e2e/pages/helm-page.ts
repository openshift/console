import type { Locator } from '@playwright/test';

import { expect } from '../fixtures';

import BasePage from './base-page';

export class HelmPage extends BasePage {
  private readonly emptyMessage = this.page.getByText('No Helm releases found');
  private readonly installCatalogLink = this.page.getByRole('link', {
    name: /browse the catalog/i,
  });
  private readonly dataViewTable = this.page.locator('[role="grid"]');
  private readonly dataViewFilters = this.page.getByTestId('data-view-filters');
  private readonly filterDropdown = this.page.locator(
    '[data-ouia-component-id="DataViewCheckboxFilter"]',
  );
  private readonly nameFilterInput = this.page.getByRole('textbox', { name: 'Filter by name' });
  private readonly statusIcon = this.page.getByTestId('success-icon');
  private readonly statusText = this.page.getByTestId('status-text');
  private readonly catalogSearch = this.page.getByPlaceholder('Filter by keyword...');
  private readonly catalogSidePane = this.page.locator('[role="dialog"]');
  private readonly releaseNameInput = this.page.locator('#form-input-releaseName-field');
  private readonly submitButton = this.page.getByTestId('save-changes');
  private readonly cancelButton = this.page.getByTestId('reset-button');
  private readonly formTitle = this.page.getByTestId('form-title');
  private readonly formSection = this.page.getByTestId('dynamic-form-field-group');
  private readonly formViewRadio = this.page.locator('#form-radiobutton-editorType-form-field');
  private readonly yamlViewRadio = this.page.locator('#form-radiobutton-editorType-yaml-field');
  private readonly chartVersionDropdown = this.page.locator('#form-dropdown-chartVersion-field');
  private readonly createDropdown = this.page.getByTestId('tab-list-page-create');
  private readonly helmReleasesTab = this.page.getByRole('tab', { name: 'Helm Releases' });
  private readonly repositoriesTab = this.page.getByRole('tab', { name: 'Repositories' });

  async navigateToHelmReleases(namespace: string): Promise<void> {
    await this.goTo(`/helm/ns/${namespace}`);
  }

  async searchByName(name: string): Promise<void> {
    const filterToggle = this.dataViewFilters.getByRole('button').first();
    await this.robustClick(filterToggle, { timeout: 60_000 });
    await this.page.getByRole('menuitem', { name: 'Name' }).click();
    await this.nameFilterInput.fill(name);
  }

  async filterByStatus(status: string): Promise<void> {
    await this.openStatusFilter();
    await this.robustClick(this.getStatusFilterItem(status));
    await this.closeStatusFilter();
  }

  async openStatusFilter(): Promise<void> {
    const filterToggle = this.dataViewFilters.getByRole('button').first();
    await this.robustClick(filterToggle);
    await this.page.getByRole('menuitem', { name: 'Status' }).click();
    await this.robustClick(this.filterDropdown);
  }

  async closeStatusFilter(): Promise<void> {
    await this.robustClick(this.filterDropdown);
  }

  getStatusFilterCheckbox(status: string): Locator {
    return this.getStatusFilterItem(status).getByRole('checkbox');
  }

  private getStatusFilterItem(status: string): Locator {
    return this.page.locator(
      `[data-ouia-component-id="DataViewCheckboxFilter-filter-item-${status.toLowerCase()}"]`,
    );
  }

  async clickReleaseName(name: string): Promise<void> {
    await this.robustClick(this.page.locator(`a[title="${name}"]`));
  }

  async clickKebabMenu(): Promise<void> {
    const kebabButton = this.page.getByTestId('kebab-button').first();
    await this.robustClick(kebabButton);
    // eslint-disable-next-line eslint-js/no-restricted-syntax
    await this.page.getByTestId('action-items').waitFor({ state: 'visible', timeout: 10_000 });
  }

  async selectAction(actionName: string): Promise<void> {
    await this.robustClick(this.page.getByTestId(actionName));
  }

  async navigateToCatalog(namespace: string): Promise<void> {
    await this.goTo(`/catalog/ns/${namespace}`);
  }

  async navigateToAddPage(namespace: string): Promise<void> {
    await this.goTo(`/add/ns/${namespace}`);
  }

  async selectHelmChartsType(): Promise<void> {
    await this.robustClick(this.page.getByTestId('tab HelmChart'));
  }

  async searchAndSelectChart(chartName: string): Promise<void> {
    await this.catalogSearch.fill(chartName);
    await this.robustClick(this.page.getByTestId(`HelmChart-${chartName}`).first());
  }

  async clickCreateOnSidePane(): Promise<void> {
    // force: true needed because the catalog side pane overlay can intercept pointer events
    await this.robustClick(this.catalogSidePane.locator('[role="button"]'), { force: true });
  }

  async enterReleaseName(name: string): Promise<void> {
    await this.releaseNameInput.clear();
    await this.releaseNameInput.fill(name);
  }

  async clickInstallButton(): Promise<void> {
    await this.robustClick(this.submitButton);
  }

  async upgradeChartVersion(): Promise<void> {
    await this.chartVersionDropdown.click();
    const items = this.page.getByTestId('console-select-item');
    const count = await items.count();
    if (count > 0) {
      await items.first().click();
    }
    const confirmButton = this.page.getByRole('button', { name: 'Proceed' });
    const confirmationRequired = await expect(confirmButton)
      .toBeVisible({ timeout: 2_000 })
      .then(
        () => true,
        () => false,
      );
    if (confirmationRequired) {
      await this.robustClick(confirmButton);
    }
  }

  async clickUpgradeButton(): Promise<void> {
    await this.robustClick(this.submitButton);
  }

  async selectRevision(): Promise<void> {
    await this.page.locator('[id^=form-radiobutton-revision]').last().check();
  }

  async clickRollbackButton(): Promise<void> {
    await this.robustClick(this.submitButton);
  }

  getEmptyMessage(): Locator {
    return this.emptyMessage;
  }

  getInstallLink(): Locator {
    return this.installCatalogLink;
  }

  getTable(): Locator {
    return this.dataViewTable;
  }

  getStatusIcon(): Locator {
    return this.statusIcon;
  }

  getStatusText(): Locator {
    return this.statusText;
  }

  getFormViewRadio(): Locator {
    return this.formViewRadio;
  }

  getYamlViewRadio(): Locator {
    return this.yamlViewRadio;
  }

  getReleaseNameInput(): Locator {
    return this.releaseNameInput;
  }

  getCancelButton(): Locator {
    return this.cancelButton;
  }

  getFormTitle(): Locator {
    return this.formTitle;
  }

  getFormSections(): Locator {
    return this.formSection;
  }

  getHelmReleasesTab(): Locator {
    return this.helmReleasesTab;
  }

  getRepositoriesTab(): Locator {
    return this.repositoriesTab;
  }

  async clickCreateDropdown(): Promise<void> {
    await this.robustClick(this.createDropdown);
  }

  async selectCreateOption(key: string): Promise<void> {
    await this.robustClick(this.page.getByTestId(key));
  }

  async clickRepositoriesTab(): Promise<void> {
    await this.robustClick(this.repositoriesTab);
  }

  async clickHelmReleasesTab(): Promise<void> {
    await this.robustClick(this.helmReleasesTab);
  }

  getCreateDropdownItem(key: string): Locator {
    return this.page.getByTestId(key);
  }

  getChartTiles(): Locator {
    return this.page.locator('[data-test^="HelmChart-"]');
  }

  getYamlEditor(): Locator {
    return this.page.locator('.monaco-editor');
  }

  getChartVersionDropdown(): Locator {
    return this.chartVersionDropdown;
  }

  getAddPageHelmCard(): Locator {
    return this.page.getByTestId('item helm');
  }

  getNonConfigurableAlert(): Locator {
    return this.page.getByText(
      "Helm release is not configurable since the Helm Chart doesn't define any values.",
    );
  }

  getClearAllFiltersButton(): Locator {
    return this.page.getByText(/clear filters/i);
  }

  getCatalogFilterGroup(groupName: string): Locator {
    return this.page.locator(`[data-test-group-name="${groupName}"]`);
  }

  getCatalogFilterItem(groupName: string, filterName: string): Locator {
    return this.page.locator(`[data-test="${groupName}-${filterName}"]`);
  }

  getCatalogSortDropdown(): Locator {
    return this.page.locator('[data-test="sort-dropdown"]');
  }

  getCertifiedBadge(): Locator {
    return this.page.locator('img[alt="Certified"]');
  }

  getCatalogSidePane(): Locator {
    return this.page.locator('[role="dialog"]');
  }

  async waitForHelmReleaseDeployed(
    ns: string,
    releaseName: string,
    timeout = 120_000,
  ): Promise<void> {
    await expect(async () => {
      await this.navigateToHelmReleases(ns);
      await this.searchByName(releaseName);
      await expect(this.statusText.first()).toContainText('Deployed', { timeout: 10_000 });
    }).toPass({ intervals: [5_000, 10_000, 15_000], timeout });
  }
}
