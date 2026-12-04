import { useEffect, useState } from 'react';
import type { Extension } from '@openshift/dynamic-plugin-sdk';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createTestPluginStore,
  addLoadedPluginFromManifest,
  createLocalPluginManifest,
} from '@console/app/src/components/console-operator/__tests__/pluginTestUtils';
import { renderWithProviders } from '@console/shared/src/test-utils/unit-test-utils';
import { LazyActionMenu } from '../LazyActionMenu';

type ProviderHook = (scope: any) => any;

const providerExtension = (contextId: string, hook: ProviderHook): Extension =>
  ({
    type: 'console.action/provider',
    properties: { contextId, provider: hook },
  }) as Extension;

let resolveProviders: (() => void) | undefined;

const useDelayedActions = () => {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    new Promise<void>((resolve) => {
      resolveProviders = resolve;
    })
      .then(() => setLoaded(true))
      .catch(() => {});
  }, []);
  return [
    [
      { id: 'delayed', label: 'Delayed action', cta: jest.fn() },
      { id: 'second', label: 'Second action', cta: jest.fn() },
    ],
    loaded,
    undefined,
  ];
};

describe('LazyActionMenu', () => {
  beforeEach(() => {
    resolveProviders = undefined;
  });

  it('positions the menu when it first mounts already open', async () => {
    const store = createTestPluginStore();
    addLoadedPluginFromManifest(store, createLocalPluginManifest('delayed-actions-plugin'), [
      providerExtension('delayed-actions', useDelayedActions),
    ]);

    renderWithProviders(<LazyActionMenu context={{ 'delayed-actions': {} }} />, {
      pluginStore: store,
    });

    const user = userEvent.setup();
    const toggle = screen.getByRole('button', { name: 'Actions' });
    // Warm up the action loader, then open the menu before providers resolve
    await user.hover(toggle);
    await user.click(toggle);

    await waitFor(() => expect(resolveProviders).toBeDefined());
    const resolve = resolveProviders;
    await act(async () => resolve());

    // The menu node only gets a placement once PatternFly's Popper picked it up;
    // a menu that first mounts already open used to stay unpositioned.
    // role="menu" is the inner MenuList; the placement lands on the Menu root.
    await waitFor(
      () =>
        // eslint-disable-next-line testing-library/no-node-access -- popper attributes live on the hoisted Menu root, outside Testing Library roles
        expect(screen.getByRole('menu').closest('[data-popper-placement]')).not.toBeNull(),
      { timeout: 5000 },
    );
    expect(screen.getByRole('menuitem', { name: 'Delayed action' })).toBeInTheDocument();
  }, 15000);

  it('supports keyboard navigation via the menu ref', async () => {
    const store = createTestPluginStore();
    addLoadedPluginFromManifest(store, createLocalPluginManifest('delayed-actions-plugin'), [
      providerExtension('delayed-actions', useDelayedActions),
    ]);

    renderWithProviders(<LazyActionMenu context={{ 'delayed-actions': {} }} />, {
      pluginStore: store,
    });

    const user = userEvent.setup();
    const toggle = screen.getByRole('button', { name: 'Actions' });
    await user.hover(toggle);
    await waitFor(() => expect(resolveProviders).toBeDefined());
    await act(async () => resolveProviders());
    await user.click(toggle);

    // PatternFly's Menu reads the ref it is given as an object (`ref.current`)
    // for its keyboard handler; a plain callback ref silently disables it.
    const firstItem = screen.getByRole('menuitem', { name: 'Delayed action' });
    await waitFor(() => expect(firstItem).toHaveFocus(), { timeout: 5000 });
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Second action' })).toHaveFocus();
  }, 15000);
});
