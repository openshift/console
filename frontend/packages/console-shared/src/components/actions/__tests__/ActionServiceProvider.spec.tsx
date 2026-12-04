import type { FC } from 'react';
import type { Extension } from '@openshift/dynamic-plugin-sdk';
import { screen, waitFor } from '@testing-library/react';
import {
  createTestPluginStore,
  addLoadedPluginFromManifest,
  createLocalPluginManifest,
} from '@console/app/src/components/console-operator/__tests__/pluginTestUtils';
import { renderWithProviders } from '@console/shared/src/test-utils/unit-test-utils';
import { ActionServiceProvider } from '../ActionServiceProvider';

type ProviderHook = (scope: any) => any;

const providerExtension = (contextId: string, hook: ProviderHook): Extension =>
  ({
    type: 'console.action/provider',
    properties: { contextId, provider: hook },
  }) as Extension;

const filterExtension = (
  contextId: string,
  filter: (scope: any, action: any) => boolean,
): Extension =>
  ({
    type: 'console.action/filter',
    properties: { contextId, filter },
  }) as Extension;

const Harness: FC<{ context: Record<string, unknown> }> = ({ context }) => (
  <ActionServiceProvider context={context}>{() => null}</ActionServiceProvider>
);

const ListHarness: FC<{ context: Record<string, unknown> }> = ({ context }) => (
  <ActionServiceProvider context={context}>
    {({ actions, loaded }) =>
      loaded && <div data-test="actions">{actions.map((a) => a.label)}</div>
    }
  </ActionServiceProvider>
);

describe('ActionServiceProvider', () => {
  it('re-runs provider hooks when a scope mutates in place', async () => {
    const store = createTestPluginStore();
    // Scopes such as topology graph elements are mutated observables: their
    // identity never changes while their contents do
    const mutableScope = { resource: { name: 'before' } };
    const useValue = jest.fn((scope: { resource: { name: string } }) => [
      [{ id: 'act', label: `Action for ${scope.resource.name}`, cta: jest.fn() }],
      true,
      undefined,
    ]);
    addLoadedPluginFromManifest(store, createLocalPluginManifest('mutable-scope-plugin'), [
      providerExtension('mutable-actions', useValue),
    ]);

    const { rerender } = renderWithProviders(
      // The sibling entry changes content, which is what makes the provider
      // re-render (deep compare fails) while the scope keeps its identity
      <Harness context={{ 'mutable-actions': mutableScope, 'other~v1~Kind': { version: 1 } }} />,
      { pluginStore: store },
    );
    await waitFor(() => expect(useValue).toHaveBeenCalled());

    const callsBefore = useValue.mock.calls.length;
    mutableScope.resource = { name: 'after' };
    rerender(
      <Harness context={{ 'mutable-actions': mutableScope, 'other~v1~Kind': { version: 2 } }} />,
    );

    await waitFor(() => expect(useValue.mock.calls.length).toBeGreaterThan(callsBefore));
    // Assert on the value produced at call time: reading the live scope object
    // would trivially show the mutated state
    const lastResult = useValue.mock.results[useValue.mock.results.length - 1].value;
    expect(lastResult[0][0].label).toBe('Action for after');
  });

  it('re-runs provider hooks when the context wrapper is recreated around an in-place mutated scope', async () => {
    const store = createTestPluginStore();
    const mutableScope = { resource: { name: 'before' } };
    const useValue = jest.fn((scope: { resource: { name: string } }) => [
      [{ id: 'act', label: `Action for ${scope.resource.name}`, cta: jest.fn() }],
      true,
      undefined,
    ]);
    addLoadedPluginFromManifest(store, createLocalPluginManifest('inline-scope-plugin'), [
      providerExtension('inline-actions', useValue),
    ]);

    // Inline (unmemoized) context wrappers are deep-equal across renders, so
    // only a context identity change can carry the mutation to the providers
    const makeContext = () => ({ 'inline-actions': mutableScope, 'other~v1~Kind': { version: 1 } });
    const { rerender } = renderWithProviders(<Harness context={makeContext()} />, {
      pluginStore: store,
    });
    await waitFor(() => expect(useValue).toHaveBeenCalled());

    const callsBefore = useValue.mock.calls.length;
    mutableScope.resource = { name: 'after' };
    rerender(<Harness context={makeContext()} />);

    await waitFor(() => expect(useValue.mock.calls.length).toBeGreaterThan(callsBefore));
    const lastResult = useValue.mock.results[useValue.mock.results.length - 1].value;
    expect(lastResult[0][0].label).toBe('Action for after');
  });

  it('re-runs action filters when a scope mutates in place', async () => {
    const store = createTestPluginStore();
    const mutableScope = { visible: true };
    // Providers may memoize their arrays on scope identity: the actions keep
    // their references while the scope contents change, so only the revision
    // can make the filter see the new state
    const actions = [{ id: 'act', label: 'Filtered action', cta: jest.fn() }];
    const useValue = jest.fn(() => [actions, true, undefined]);
    const filter = jest.fn((scope: { visible: boolean }) => scope.visible);
    addLoadedPluginFromManifest(store, createLocalPluginManifest('filter-plugin'), [
      providerExtension('filtered-actions', useValue),
      filterExtension('filtered-actions', filter),
    ]);

    const { rerender } = renderWithProviders(
      <ListHarness context={{ 'filtered-actions': mutableScope }} />,
      { pluginStore: store },
    );
    expect(await screen.findByTestId('actions')).toHaveTextContent('Filtered action');

    mutableScope.visible = false;
    rerender(
      <ListHarness
        context={{ 'filtered-actions': mutableScope, 'other~v1~Kind': { version: 2 } }}
      />,
    );

    await waitFor(() => expect(screen.getByTestId('actions')).toBeEmptyDOMElement());
  });
});
