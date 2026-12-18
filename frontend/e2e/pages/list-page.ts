import { type Locator, type Page, type Request, expect } from '@playwright/test';

import BasePage from './base-page';
import { escapeRegExp } from '../utils/selector-utils';

/** Saved widths by table ID and column ID, as stored by useConsoleDataViewResizableColumns. */
type ColumnWidths = Record<string, Record<string, number>>;

// COLUMN_WIDTH_USER_PREFERENCE_KEY in @console/shared.
const COLUMN_WIDTHS_KEY = 'console.tableColumnsWidth';
// User settings key in localStorage when SERVER_FLAGS.userSettingsLocation is 'localstorage'.
const LOCAL_USER_SETTINGS_KEY = 'console-user-settings';
const USER_SETTINGS_CONFIG_MAPS_PATH =
  'api/kubernetes/api/v1/namespaces/openshift-console-user-settings/configmaps/';
const DATA_VIEW_TEST_ID_PREFIX = 'console-data-view-';

/** Waits for and reads the saved width of one ConsoleDataView column in the user's settings. */
class SavedColumnWidth {
  private configMapURL?: string;

  private constructor(
    private readonly page: Page,
    private readonly tableID: string,
    private readonly columnID: string,
    private readonly configMapsURL: string,
    private readonly usesLocalStorage: boolean,
  ) {}

  static async create(header: Locator, columnID: string): Promise<SavedColumnWidth> {
    const page = header.page();
    const dataViewTestID = await header
      .locator(`xpath=ancestor::*[starts-with(@data-test, "${DATA_VIEW_TEST_ID_PREFIX}")][1]`)
      .getAttribute('data-test', { timeout: 30_000 });
    const tableID = dataViewTestID?.slice(DATA_VIEW_TEST_ID_PREFIX.length);
    if (!tableID) {
      throw new Error(`No ConsoleDataView ID found for the ${columnID} column`);
    }
    const { basePath, userSettingsLocation } = await page.evaluate(() => ({
      basePath: window.SERVER_FLAGS.basePath,
      userSettingsLocation: window.SERVER_FLAGS.userSettingsLocation,
    }));
    const configMapsURL = new URL(`${basePath}${USER_SETTINGS_CONFIG_MAPS_PATH}`, page.url()).href;
    return new SavedColumnWidth(
      page,
      tableID,
      columnID,
      configMapsURL,
      userSettingsLocation === 'localstorage',
    );
  }

  /**
   * Runs `action` and returns the column width that its user-settings write saved. In
   * ConfigMap mode this waits past 429 retries for the write whose width satisfies
   * `isExpected`, fails if that write does not succeed, and times out after 30s if no such
   * write completes (for example, when it is aborted or every retry is throttled).
   */
  async waitForSave(
    action: () => Promise<void>,
    isExpected: (width: number | undefined) => boolean,
  ): Promise<number | undefined> {
    if (this.usesLocalStorage) {
      let width: number | undefined;
      await action();
      await expect
        .poll(async () => isExpected((width = await this.read())), { timeout: 30_000 })
        .toBe(true);
      return width;
    }
    const [response] = await Promise.all([
      this.page
        .waitForResponse(
          (r) => {
            const widths = this.writtenWidths(r.request());
            return r.status() !== 429 && widths !== undefined && isExpected(this.widthIn(widths));
          },
          { timeout: 30_000 },
        )
        .catch((error: Error) => {
          if (error.name !== 'TimeoutError') {
            throw error;
          }
          throw new Error(
            `No successful user settings write for the ${this.columnID} column within 30s`,
            { cause: error },
          );
        }),
      action(),
    ]);
    expect(
      response.ok(),
      `user settings write for the ${this.columnID} column returned HTTP ${response.status()}`,
    ).toBe(true);
    this.configMapURL = response.url();
    return this.widthIn(this.writtenWidths(response.request()));
  }

  /** Waits until the user settings hold `width`; `undefined` means no saved width. */
  async expectSaved(width: number | undefined): Promise<void> {
    await expect(async () => {
      expect(await this.read(), `saved width of ${this.columnID} in ${this.tableID}`).toBe(width);
    }).toPass({ timeout: 30_000 });
  }

  private widthIn(widths: ColumnWidths | undefined): number | undefined {
    return widths?.[this.tableID]?.[this.columnID];
  }

  // Column widths sent by a PATCH of the user's own settings ConfigMap, if `request` is one.
  private writtenWidths(request: Request): ColumnWidths | undefined {
    const url = request.url();
    const isUserSettings = this.configMapURL
      ? url === this.configMapURL
      : url.startsWith(this.configMapsURL) &&
        /^user-settings-[^/?#]+$/.test(url.slice(this.configMapsURL.length));
    if (request.method() !== 'PATCH' || !isUserSettings) {
      return undefined;
    }
    const value = request.postDataJSON()?.data?.[COLUMN_WIDTHS_KEY];
    return typeof value === 'string' ? JSON.parse(value) : undefined;
  }

  private async read(): Promise<number | undefined> {
    if (this.usesLocalStorage) {
      const settings = await this.page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) ?? '{}'),
        LOCAL_USER_SETTINGS_KEY,
      );
      return this.widthIn(settings[COLUMN_WIDTHS_KEY]);
    }
    if (!this.configMapURL) {
      throw new Error('No user settings ConfigMap write has been observed yet');
    }
    const response = await this.page.request.get(this.configMapURL);
    expect(response.ok(), `GET ${this.configMapURL} returned HTTP ${response.status()}`).toBe(true);
    const value = (await response.json()).data?.[COLUMN_WIDTHS_KEY];
    return this.widthIn(value ? JSON.parse(value) : undefined);
  }
}

export class ListPage extends BasePage {
  private readonly pageHeading: Locator = this.page.getByTestId('page-heading').locator('h1');
  private readonly dataViewTable: Locator = this.page.getByTestId('data-view-table');
  private readonly dataViewCells: Locator = this.page.locator('[data-test^="data-view-cell-"]');
  private readonly nameFilterInput = this.page.getByRole('textbox', { name: 'Filter by name' });
  private readonly dataViewFilters = this.page.locator(
    '[data-ouia-component-id="DataViewFilters"]',
  );
  private readonly singleFilterGroup: Locator = this.page.locator(
    '.co-console-data-view-single-filter .pf-v6-c-toolbar__group.pf-m-filter-group',
  );
  private readonly namespaceDropdown = this.page.getByTestId('namespace-bar-dropdown');
  private readonly resourceRows = this.page.getByTestId('resource-row');
  private readonly nameFilter = this.page.getByTestId('name-filter-input');
  private readonly createButton = this.page.getByTestId('item-create');
  private readonly resetColumnWidthsButton = this.page.getByTestId('reset-column-widths');

  get heading(): Locator {
    return this.pageHeading;
  }

  get table(): Locator {
    return this.dataViewTable;
  }

  get cells(): Locator {
    return this.dataViewCells;
  }

  get filterGroupToggles(): Locator {
    return this.singleFilterGroup.locator('.pf-v6-c-menu-toggle');
  }

  async navigateToListPage(url: string): Promise<void> {
    await this.goTo(url);
  }

  cell(resourceName: string, cellName = 'name'): Locator {
    return this.page.getByTestId(`data-view-cell-${resourceName}-${cellName}`);
  }

  resourceLink(name: string): Locator {
    return this.page.getByTestId(name);
  }

  async waitForRows(): Promise<void> {
    try {
      await expect(this.dataViewTable).toBeVisible({ timeout: 15_000 });
    } catch {
      await this.retryOnError();
      await expect(this.dataViewTable).toBeVisible({ timeout: 30_000 });
    }
  }

  async filterByName(name: string): Promise<void> {
    const filterToggle = this.dataViewFilters.locator('.pf-v6-c-menu-toggle').first();
    await this.robustClick(filterToggle, { timeout: 60_000 });
    await this.page.locator('.pf-v6-c-menu__list-item', { hasText: 'Name' }).click();
    await this.nameFilterInput.fill(name);
  }

  async filterByNameInput(name: string): Promise<void> {
    await this.nameFilter.or(this.nameFilterInput).fill(name);
  }

  async verifyColumnResizing(columnId: string): Promise<void> {
    const resizeButton = this.page.getByRole('button', {
      name: `Resize ${columnId} column`,
      exact: true,
    });
    const header = this.dataViewTable.getByRole('columnheader').filter({ has: resizeButton });
    // style.minWidth can be empty after a column-width reset.
    const getWidth = () =>
      header.evaluate((el: HTMLElement) => {
        const w = parseFloat(el.style.minWidth);
        return Number.isNaN(w) ? el.getBoundingClientRect().width : w;
      });
    const savedWidth = await SavedColumnWidth.create(header, columnId);
    const isReset = (width: number | undefined) => width === undefined;
    const isResized = (width: number | undefined) => width !== undefined;

    await savedWidth.waitForSave(() => this.robustClick(this.resetColumnWidthsButton), isReset);
    await savedWidth.expectSaved(undefined);
    const initialWidth = await getWidth();

    // Each step is saved before the next one so that the writes cannot be reordered.
    let finalWidth: number | undefined;
    for (let step = 0; step < 8; step++) {
      finalWidth = await savedWidth.waitForSave(
        () => resizeButton.press('Shift+ArrowRight'),
        isResized,
      );
    }
    await expect.poll(getWidth).toBeGreaterThan(initialWidth);
    // CSS serializes min-width to six significant digits, hence the 0.01px tolerance.
    let sample: number | undefined;
    await expect(async () => {
      const previousSample = sample;
      sample = await getWidth();
      expect(sample, `${columnId} column width settled`).toBe(previousSample);
      expect(Math.abs(sample - finalWidth), `${columnId} column width vs saved width`).toBeLessThan(
        0.01,
      );
    }).toPass({ timeout: 30_000 });
    const resizedWidth = sample;
    await savedWidth.expectSaved(finalWidth);
    await this.page.reload();
    await this.waitForRows();
    // The persisted width depends on user settings (ConfigMap-backed on a real
    // cluster), a separate async load from the table becoming visible, so this
    // needs a longer timeout than the default 5s to avoid racing it in CI.
    // Allow a few pixels of rendering variance (scrollbars, rounding) between
    // the saved and restored width.
    await expect.poll(getWidth, { timeout: 30_000 }).toBeGreaterThanOrEqual(resizedWidth - 4);
    const restoredWidth = await getWidth();
    expect(Math.abs(restoredWidth - resizedWidth)).toBeLessThanOrEqual(4);

    await savedWidth.waitForSave(() => this.robustClick(this.resetColumnWidthsButton), isReset);
    // The reset also persists user settings asynchronously.
    await expect.poll(getWidth, { timeout: 30_000 }).toBeLessThanOrEqual(initialWidth + 4);
  }

  getCell(resourceName: string, cellName = 'name'): Locator {
    return this.page.getByTestId(`data-view-cell-${resourceName}-${cellName}`);
  }

  async clickRowByName(resourceName: string): Promise<void> {
    const dataViewLink = this.getCell(resourceName).locator('a').first();
    const standardLink = this.page.getByTestId(resourceName);
    await this.robustClick(dataViewLink.or(standardLink).first());
  }

  getNamespaceDropdown(): Locator {
    return this.namespaceDropdown;
  }

  getDataViewTable(): Locator {
    return this.dataViewTable;
  }

  getResourceRows(): Locator {
    return this.resourceRows;
  }

  getCreateButton(): Locator {
    return this.createButton;
  }

  async clickCreateButton(): Promise<void> {
    await this.robustClick(this.createButton);
  }

  async clickCreateDropdownItem(itemName: string): Promise<void> {
    await this.robustClick(this.createButton);
    await this.page.getByRole('menuitem', { name: itemName }).click();
  }

  async clickCreateYAMLDropdownButton(): Promise<void> {
    await this.robustClick(this.createButton);
    const yamlMenuItem = this.page.getByTestId('dropdown-menu-yaml');
    if ((await yamlMenuItem.count()) > 0) {
      await this.robustClick(yamlMenuItem);
    }
  }

  async clickKebabAction(resourceName: string, actionName: string): Promise<void> {
    const dataViewCell = this.getCell(resourceName);
    const standardCell = this.page.getByTestId(resourceName);
    const cell = dataViewCell.or(standardCell).first();
    const row = cell.locator('xpath=ancestor::tr');
    const kebab = row.getByTestId('kebab-button');
    await this.robustClick(kebab);
    await this.robustClick(this.page.getByTestId(actionName));
  }

  async clickResourceRowKebabAction(resourceName: string, actionName: string): Promise<void> {
    const row = this.resourceRows.filter({ hasText: resourceName }).first();
    const kebab = row.getByTestId('kebab-button');
    await this.robustClick(kebab);
    await this.robustClick(this.page.getByTestId(actionName));
  }

  async filterByCheckbox(filterName: string, checkboxLabel: string): Promise<void> {
    const dataViewToggle = this.dataViewFilters.locator('.pf-v6-c-menu-toggle').first();
    const standardToggle = this.page.getByTestId('filter-dropdown-toggle').locator('button');
    const toggle = dataViewToggle.or(standardToggle).first();
    await this.robustClick(toggle);

    if (await this.dataViewFilters.isVisible()) {
      await this.page.locator('.pf-v6-c-menu__list-item', { hasText: filterName }).click();
      const checkboxFilter = this.page.locator('[data-ouia-component-id="DataViewCheckboxFilter"]');
      await this.robustClick(checkboxFilter);
      const filterItem = this.page.locator(
        `[data-ouia-component-id="DataViewCheckboxFilter-filter-item-${checkboxLabel}"]`,
      );
      await this.robustClick(filterItem);
      await this.robustClick(checkboxFilter);
    } else {
      const filterItem = this.page.locator(`[data-test-row-filter="${checkboxLabel}"]`);
      await this.robustClick(filterItem);
    }
  }

  async clickStatusButton(resourceName: string): Promise<void> {
    const cell = this.getCell(resourceName);
    const row = cell.locator('xpath=ancestor::tr');
    const statusButton = row.getByTestId('popover-status-button');
    await this.robustClick(statusButton, { timeout: 30_000, force: true });
  }

  async clickDebugContainerLink(containerName: string): Promise<void> {
    await this.robustClick(this.page.getByTestId(`popup-debug-container-link-${containerName}`), {
      timeout: 30_000,
    });
  }

  async clickFirstRowLink(): Promise<void> {
    const firstLink = this.dataViewCells.first().locator('a').first();
    await this.robustClick(firstLink);
  }

  async clickFirstRowLinkMatching(pattern: RegExp): Promise<void> {
    const safeFlags = pattern.flags.replace(/[gy]/g, '');
    const safePattern = new RegExp(pattern.source, safeFlags);
    const links = this.dataViewCells.locator('a');
    // eslint-disable-next-line eslint-js/no-restricted-syntax
    await links.first().waitFor({ state: 'visible', timeout: 30_000 });
    const count = await links.count();
    for (let i = 0; i < count; i++) {
      const text = await links.nth(i).textContent();
      if (text && safePattern.test(text)) {
        await this.robustClick(links.nth(i));
        return;
      }
    }
    throw new Error(`No row link matching ${pattern} found`);
  }

  async getFirstCellText(): Promise<string> {
    const link = this.page.locator('[data-test^="data-view-cell-"]').first().locator('a').first();
    return (await link.textContent()) ?? '';
  }

  async selectProject(projectName: string): Promise<void> {
    const dropdownButton = this.namespaceDropdown.getByRole('button');
    await this.robustClick(dropdownButton);

    const searchInput = this.page.getByRole('searchbox', { name: 'Select project...' });
    // eslint-disable-next-line eslint-js/no-restricted-syntax
    await searchInput.waitFor({ state: 'visible' });

    const systemSwitch = this.page.getByTestId('showSystemSwitch');
    if ((await systemSwitch.count()) > 0 && !(await systemSwitch.isChecked())) {
      await systemSwitch.check();
    }

    await searchInput.fill(projectName);
    const item = this.page
      .getByTestId('namespace-dropdown-item-text')
      .filter({ hasText: new RegExp(`^${escapeRegExp(projectName)}$`) });
    await this.robustClick(item);
  }

  async selectAllProjects(): Promise<void> {
    const dropdownButton = this.namespaceDropdown.getByRole('button');
    await this.robustClick(dropdownButton);
    const item = this.page
      .getByTestId('namespace-dropdown-item-text')
      .filter({ hasText: /^All Projects$/ });
    await this.robustClick(item);
  }

  async navigateToPodsList(): Promise<void> {
    await this.goTo('/k8s/all-namespaces/pods');
  }

  async createProject(projectName: string): Promise<void> {
    await this.robustClick(this.page.getByRole('button', { name: 'Create Project' }));
    await expect(this.page.locator('h1', { hasText: 'Create Project' })).toBeVisible({
      timeout: 20_000,
    });
    await this.page.getByTestId('input-name').fill(projectName);
    await this.robustClick(this.page.getByRole('button', { name: 'Create', exact: true }));
  }
}
