import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppDrawer } from '@console/dynamic-plugin-sdk/src/extensions/app-drawer';
import type { ResolvedExtension } from '@console/dynamic-plugin-sdk/src/types';
import { AppDrawerContext } from '@console/shared/src/hooks/useAppDrawer';
import { renderWithProviders } from '@console/shared/src/test-utils/unit-test-utils';
import { AppDrawerHost } from '../AppDrawerHost';

const getDrawerExtension = (id: string, label: string) =>
  ({
    pluginID: 'test-plugin',
    pluginName: 'test-plugin',
    properties: { id, label, panel: () => `${label} content` },
    type: 'console.app/drawer',
    uid: id,
  }) as ResolvedExtension<AppDrawer>;

const firstDrawer = getDrawerExtension('first', 'First drawer');
const secondDrawer = getDrawerExtension('second', 'Second drawer');

const setDrawerOpen = jest.fn();

const renderAppDrawerHost = (
  openDrawers: ResolvedExtension<AppDrawer>[],
  activeDrawerId?: string,
) =>
  renderWithProviders(
    <AppDrawerContext.Provider value={{ activeDrawerId, openDrawers, setDrawerOpen }}>
      <AppDrawerHost>Page content</AppDrawerHost>
    </AppDrawerContext.Provider>,
  );

describe('AppDrawerHost', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders only the page when no drawer is open', () => {
    renderAppDrawerHost([]);

    expect(screen.getByText('Page content')).toBeVisible();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('renders a single open drawer with its label as the heading', () => {
    renderAppDrawerHost([firstDrawer], 'first');

    expect(screen.getByText('Page content')).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'First drawer' })).toBeVisible();
    expect(screen.getByText('First drawer content')).toBeVisible();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('closes a single open drawer from the close button', async () => {
    const user = userEvent.setup();
    renderAppDrawerHost([firstDrawer], 'first');

    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(setDrawerOpen).toHaveBeenCalledWith('first', false);
  });

  it('renders multiple open drawers as tabs and shows the active drawer', () => {
    renderAppDrawerHost([firstDrawer, secondDrawer], 'second');

    expect(screen.getByRole('tablist')).toBeVisible();
    expect(screen.getByRole('tab', { name: 'First drawer' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getByRole('tab', { name: 'Second drawer' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel', { name: 'Second drawer' })).toHaveTextContent(
      'Second drawer content',
    );
    expect(screen.getByText('Second drawer content')).toBeVisible();
    expect(screen.getByText('First drawer content')).not.toBeVisible();
  });

  it('shows a drawer when its tab is selected', async () => {
    const user = userEvent.setup();
    renderAppDrawerHost([firstDrawer, secondDrawer], 'second');

    await user.click(screen.getByRole('tab', { name: 'First drawer' }));

    expect(setDrawerOpen).toHaveBeenCalledWith('first', true);
  });

  it('closes a drawer from its tab close button', async () => {
    const user = userEvent.setup();
    renderAppDrawerHost([firstDrawer, secondDrawer], 'second');

    await user.click(screen.getByRole('button', { name: 'Close First drawer' }));

    expect(setDrawerOpen).toHaveBeenCalledWith('first', false);
  });

  describe('layout change notifications', () => {
    const onLayoutChange = jest.fn();

    beforeEach(() => {
      jest.useFakeTimers();
      window.addEventListener('sidebar_toggle', onLayoutChange);
    });

    afterEach(() => {
      window.removeEventListener('sidebar_toggle', onLayoutChange);
      jest.useRealTimers();
    });

    it('notifies the page once the drawer has opened', () => {
      renderAppDrawerHost([firstDrawer], 'first');
      onLayoutChange.mockClear();

      act(() => jest.advanceTimersByTime(250));

      expect(onLayoutChange).toHaveBeenCalledTimes(1);
    });

    it('notifies the page when the panel is resized', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      renderAppDrawerHost([firstDrawer], 'first');
      act(() => jest.runOnlyPendingTimers());
      onLayoutChange.mockClear();

      await user.pointer([
        { keys: '[MouseLeft>]', target: screen.getByRole('separator', { name: 'Resize' }) },
        { keys: '[/MouseLeft]' },
      ]);

      expect(onLayoutChange).toHaveBeenCalledTimes(1);
    });
  });
});
