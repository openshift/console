import type { Locator } from '@playwright/test';

import { expect } from '../fixtures';

import BasePage from './base-page';

/**
 * The project/namespace selector bar rendered above most resource pages, plus the
 * default-namespace security warning the bar renders underneath itself.
 */
export class NamespaceBarPage extends BasePage {
  private readonly namespaceBarDropdown = this.page.getByTestId('namespace-bar-dropdown');
  private readonly dropdownMenu = this.page.getByTestId('namespace-dropdown-menu');
  private readonly dropdownFilter = this.page.getByTestId('dropdown-text-filter');
  private readonly showDefaultsSwitch = this.page.getByTestId('showSystemSwitch');
  private readonly warningAlert = this.page.getByTestId('default-namespace-warning-alert');

  async navigateTo(url: string): Promise<void> {
    await this.goTo(url);
  }

  getWarningAlert(): Locator {
    return this.warningAlert;
  }

  getDropdownMenu(): Locator {
    return this.dropdownMenu;
  }

  /** "Default" labels rendered next to system namespaces in the open dropdown. */
  getDefaultLabels(): Locator {
    return this.dropdownMenu.getByTestId('default-namespace-label');
  }

  getMenuItems(): Locator {
    return this.dropdownMenu.getByTestId('dropdown-menu-item-link');
  }

  async openDropdown(): Promise<void> {
    // The toggle click can be lost while the component hydrates.
    await expect(async () => {
      const isOpen = await this.dropdownMenu.isVisible().catch(() => false);
      if (!isOpen) {
        await this.namespaceBarDropdown.getByRole('button').click({ timeout: 5_000 });
      }
      await expect(this.dropdownMenu).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
  }

  /** The dropdown hides system namespaces behind a toggle; turn it on. */
  async showDefaultNamespaces(): Promise<void> {
    // Click the switch label and retry until the checked state sticks.
    await expect(async () => {
      if (await this.showDefaultsSwitch.isChecked()) {
        return;
      }
      const label = this.page.locator(
        `label[for="${await this.showDefaultsSwitch.getAttribute('id')}"]`,
      );
      await label.click({ timeout: 5_000 });
      await expect(this.showDefaultsSwitch).toBeChecked({ timeout: 3_000 });
    }).toPass({ timeout: 15_000 });
  }

  async filterDropdown(text: string): Promise<void> {
    await this.dropdownFilter.fill(text);
  }
}
