import { switchPerspective } from '@console/dev-console/integration-tests/support/constants';
// eslint-disable-next-line import/no-cycle
import { app } from '@console/dev-console/integration-tests/support/pages/app';

const PERSPECTIVE_MENU_MAX_TOGGLE_CLICKS = 3;
const PERSPECTIVE_MENU_OPEN_WAIT_MS = 5000;

// Opens the perspective switcher menu. A toggle click can be lost, for example when the
// toggle re-renders, and an assertion only retries queries, never the click. So wait
// briefly for aria-expanded="true" after each click and click again while the menu is
// still closed. Before every click the toggle is re-queried, and the click is skipped if
// the toggle is already expanded, because a click closes the menu. That check and the click
// are not atomic: if the menu opens in between, the click closes it and the next attempt,
// if any, opens it again.
const openPerspectiveMenu = (perspective: string, clicks = 0) => {
  cy.byLegacyTestID('perspective-switcher-toggle').then(($toggle) => {
    const expanded = $toggle.attr('aria-expanded');
    if (expanded === 'true') {
      return;
    }
    if (clicks >= PERSPECTIVE_MENU_MAX_TOGGLE_CLICKS) {
      throw new Error(
        `Perspective switcher menu did not open after ${clicks} clicks while switching to the "${perspective}" perspective (aria-expanded="${expanded}")`,
      );
    }
    if (clicks > 0) {
      const attempt = `${clicks + 1}/${PERSPECTIVE_MENU_MAX_TOGGLE_CLICKS}`;
      cy.log(`Perspective switcher menu did not open, clicking the toggle again (${attempt})`);
    }
    cy.byLegacyTestID('perspective-switcher-toggle').click();
    // Pass once the menu is open or the wait has elapsed; the next call decides whether to
    // click again. The deadline starts at the first check after the click, and the query
    // timeout only has to outlast it (.should() itself takes no timeout option).
    let deadline: number | undefined;
    cy.byLegacyTestID('perspective-switcher-toggle', {
      timeout: 2 * PERSPECTIVE_MENU_OPEN_WAIT_MS,
    }).should(($el) => {
      if (deadline === undefined) {
        deadline = Date.now() + PERSPECTIVE_MENU_OPEN_WAIT_MS;
      }
      if ($el.attr('aria-expanded') !== 'true' && Date.now() < deadline) {
        throw new Error('Waiting for the perspective switcher menu to open');
      }
    });
    openPerspectiveMenu(perspective, clicks + 1);
  });
};

export const nav = {
  sidenav: {
    switcher: {
      shouldHaveText: (text: string) => {
        // Wait for toggle to be visible and have the expected text.
        // Check .pf-v6-c-menu-toggle__text specifically. PF appends the
        // dropdown menu inside the toggle element, so .text() on the toggle
        // itself would include menu item labels.
        cy.byLegacyTestID('perspective-switcher-toggle')
          .should('be.visible')
          .then(($toggle) => {
            if (text === switchPerspective.Administrator) {
              if ($toggle.attr('id') === 'core-platform-perspective') {
                cy.log('Admin is the only perspective available');
                return;
              }
            }
            cy.byLegacyTestID('perspective-switcher-toggle')
              .find('.pf-v6-c-menu-toggle__text', { timeout: 30000 })
              .should('contain.text', text);
          });
      },
      changePerspectiveTo: (newPerspective: string) => {
        app.waitForDocumentLoad();
        // Collapse any expanded nav groups (e.g., Favorites) to prevent overflow clipping
        // of the perspective switcher
        cy.get('body').then(($body) => {
          const $expandedItems = $body.find('.pf-v6-c-nav__item.pf-m-expanded');
          if ($expandedItems.length > 0) {
            $expandedItems.each((_, el) => {
              cy.wrap(el).find('button.pf-v6-c-nav__link').click();
            });
            // Wait for collapse animation to complete
            // eslint-disable-next-line cypress/no-unnecessary-waiting
            cy.wait(300);
          }
        });
        switch (newPerspective) {
          case 'Core platform':
          case 'core platform':
          case 'Admin':
          case 'admin':
            cy.byLegacyTestID('perspective-switcher-toggle')
              .should('be.visible')
              .then(($toggle) => {
                if ($toggle.attr('id') === 'core-platform-perspective') {
                  cy.log('Admin is the only perspective available');
                  cy.byLegacyTestID('perspective-switcher-toggle').should('be.visible');
                  return;
                }

                // Read text from .pf-v6-c-menu-toggle__text to avoid picking up
                // dropdown menu item text appended inside the toggle by PF popper.
                const $label = $toggle.find('.pf-v6-c-menu-toggle__text');
                const toggleText = ($label.length ? $label.text() : $toggle.text()).trim();

                if (toggleText.includes('Core platform')) {
                  cy.log('Already on admin perspective');
                } else {
                  openPerspectiveMenu(newPerspective);

                  // Wait for menu options to be visible instead of fixed delay
                  cy.byLegacyTestID('perspective-switcher-menu-option', { timeout: 10000 })
                    .should('be.visible')
                    .contains(newPerspective)
                    .click();
                }
              });
            break;
          case 'Developer':
          case 'developer':
          case 'Dev':
          case 'dev':
            // Check if we're already on Developer, if not, switch.
            // Read text from .pf-v6-c-menu-toggle__text to avoid picking up
            // dropdown menu item text (PF appends the menu inside the toggle
            // element via popperProps.appendTo).
            cy.byLegacyTestID('perspective-switcher-toggle')
              .should('be.visible')
              .find('.pf-v6-c-menu-toggle__text')
              .invoke('text')
              .then((currentText) => {
                const trimmedText = currentText.trim();
                cy.log(`Current perspective: "${trimmedText}"`);

                if (trimmedText === 'Developer') {
                  cy.log('Already on Developer perspective');
                } else {
                  // Not on Developer - switch to it
                  cy.log(`Switching from "${trimmedText}" to Developer`);

                  openPerspectiveMenu('Developer');

                  // Wait for menu options to be visible instead of fixed delay
                  cy.byLegacyTestID('perspective-switcher-menu-option', { timeout: 10000 })
                    .should('be.visible')
                    .contains('Developer')
                    .click();
                }
              });

            // Wait for the switch to complete (whether we just switched or were already there)
            cy.byLegacyTestID('perspective-switcher-toggle', { timeout: 15000 })
              .find('.pf-v6-c-menu-toggle__text')
              .should('contain.text', 'Developer');
            break;
          default:
            cy.byLegacyTestID('perspective-switcher-toggle').click();
            cy.byLegacyTestID('perspective-switcher-menu-option', { timeout: 10000 })
              .should('be.visible')
              .contains(newPerspective)
              .click();
        }
      },
    },
    clusters: {
      shouldHaveText: (text: string) => cy.byLegacyTestID('cluster-dropdown-toggle').contains(text),
      changeClusterTo: (newCluster: string) =>
        cy
          .byLegacyTestID('cluster-dropdown-toggle')
          .click()
          .byLegacyTestID('cluster-dropdown-item')
          .contains(newCluster)
          .click(),
    },
    shouldHaveNavSection: (path: string[]) => {
      cy.get('#page-sidebar').contains(path[0]);
      if (path.length === 2) {
        cy.get('#page-sidebar').contains(path[1]);
      }
    },
    shouldNotHaveNavSection: (path: string[]) => {
      cy.get('#page-sidebar').should('not.have.text', path[0]);
      if (path.length === 2) {
        cy.get('#page-sidebar').should('not.have.text', path[1]);
      }
    },
    clickNavLink: (path: string[]) => cy.clickNavLink(path),
  },
};
