import type { FC, ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import type { AppDrawer } from '@console/dynamic-plugin-sdk/src/extensions/app-drawer';
import type { ResolvedExtension } from '@console/dynamic-plugin-sdk/src/types';
import { AppDrawerContext, useAppDrawer } from '../useAppDrawer';

const getDrawerExtension = (id: string) =>
  ({
    pluginID: 'test-plugin',
    pluginName: 'test-plugin',
    properties: { id, label: id, panel: () => null },
    type: 'console.app/drawer',
    uid: id,
  }) as ResolvedExtension<AppDrawer>;

const setDrawerOpen = jest.fn();

const renderUseAppDrawer = (id: string) => {
  const Wrapper: FC<{ children: ReactNode }> = ({ children }) => (
    <AppDrawerContext.Provider
      value={{
        activeDrawerId: 'active',
        openDrawers: [getDrawerExtension('background'), getDrawerExtension('active')],
        setDrawerOpen,
      }}
    >
      {children}
    </AppDrawerContext.Provider>
  );
  return renderHook(() => useAppDrawer(id), { wrapper: Wrapper });
};

describe('useAppDrawer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports a shown drawer as open and active', () => {
    const { result } = renderUseAppDrawer('active');

    expect(result.current.isOpen).toBe(true);
    expect(result.current.isActive).toBe(true);
  });

  it('reports a drawer in a background tab as open but not active', () => {
    const { result } = renderUseAppDrawer('background');

    expect(result.current.isOpen).toBe(true);
    expect(result.current.isActive).toBe(false);
  });

  it('reports a closed drawer as neither open nor active', () => {
    const { result } = renderUseAppDrawer('closed');

    expect(result.current.isOpen).toBe(false);
    expect(result.current.isActive).toBe(false);
  });

  it('opens and closes the drawer', () => {
    const { result } = renderUseAppDrawer('closed');

    result.current.open();
    expect(setDrawerOpen).toHaveBeenLastCalledWith('closed', true);

    result.current.close();
    expect(setDrawerOpen).toHaveBeenLastCalledWith('closed', false);
  });

  it('closes a shown drawer when toggled', () => {
    const { result } = renderUseAppDrawer('active');

    result.current.toggle();

    expect(setDrawerOpen).toHaveBeenCalledWith('active', false);
  });

  it('shows a drawer in a background tab when toggled', () => {
    const { result } = renderUseAppDrawer('background');

    result.current.toggle();

    expect(setDrawerOpen).toHaveBeenCalledWith('background', true);
  });

  it('opens a closed drawer when toggled', () => {
    const { result } = renderUseAppDrawer('closed');

    result.current.toggle();

    expect(setDrawerOpen).toHaveBeenCalledWith('closed', true);
  });

  it('returns the same result while the drawer state is unchanged', () => {
    const { rerender, result } = renderUseAppDrawer('active');
    const initialResult = result.current;

    rerender();

    expect(result.current).toBe(initialResult);
  });

  it('warns and reports the drawer as closed outside of AppDrawerProvider', () => {
    const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useAppDrawer('drawer'));

    result.current.open();

    expect(result.current.isOpen).toBe(false);
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining("useAppDrawer('drawer')"));
    consoleWarn.mockRestore();
  });
});
