import { act, renderHook } from '@testing-library/react';
import { useResolvedExtensions } from '@console/dynamic-plugin-sdk/src/api/useResolvedExtensions';
import type { AppDrawer } from '@console/dynamic-plugin-sdk/src/extensions/app-drawer';
import type { ResolvedExtension } from '@console/dynamic-plugin-sdk/src/types';
import { useAppDrawer } from '@console/shared/src/hooks/useAppDrawer';
import { AppDrawerProvider } from '../AppDrawerProvider';

jest.mock('@console/dynamic-plugin-sdk/src/api/useResolvedExtensions', () => ({
  useResolvedExtensions: jest.fn(),
}));

const useResolvedExtensionsMock = useResolvedExtensions as jest.Mock;

const getDrawerExtension = (id: string) =>
  ({
    pluginID: 'test-plugin',
    pluginName: 'test-plugin',
    properties: { id, label: id, panel: () => null },
    type: 'console.app/drawer',
    uid: id,
  }) as ResolvedExtension<AppDrawer>;

const firstDrawer = getDrawerExtension('first');
const secondDrawer = getDrawerExtension('second');
const thirdDrawer = getDrawerExtension('third');
const lateDrawer = getDrawerExtension('late');

const renderAppDrawers = () =>
  renderHook(
    () => ({
      first: useAppDrawer('first'),
      late: useAppDrawer('late'),
      second: useAppDrawer('second'),
      third: useAppDrawer('third'),
      unknown: useAppDrawer('unknown'),
    }),
    { wrapper: AppDrawerProvider },
  );

describe('AppDrawerProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useResolvedExtensionsMock.mockReturnValue([[firstDrawer, secondDrawer, thirdDrawer], true]);
  });

  it('starts with all drawers closed', () => {
    const { result } = renderAppDrawers();

    expect(result.current.first.isOpen).toBe(false);
    expect(result.current.first.isActive).toBe(false);
  });

  it('opens and shows a drawer', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());

    expect(result.current.first.isOpen).toBe(true);
    expect(result.current.first.isActive).toBe(true);
  });

  it('closes a drawer', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.first.close());

    expect(result.current.first.isOpen).toBe(false);
    expect(result.current.first.isActive).toBe(false);
  });

  it('shows a newly opened drawer and keeps the others open in the background', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.second.open());

    expect(result.current.first.isOpen).toBe(true);
    expect(result.current.first.isActive).toBe(false);
    expect(result.current.second.isActive).toBe(true);
  });

  it('closes the shown drawer when toggled', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.second.open());
    act(() => result.current.second.toggle());

    expect(result.current.second.isOpen).toBe(false);
    expect(result.current.first.isActive).toBe(true);
  });

  it('shows a drawer that is open in the background when toggled', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.second.open());
    act(() => result.current.first.toggle());

    expect(result.current.first.isActive).toBe(true);
    expect(result.current.second.isOpen).toBe(true);
    expect(result.current.second.isActive).toBe(false);
  });

  it('shows the drawer before the shown drawer when it closes', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.second.open());
    act(() => result.current.third.open());
    act(() => result.current.third.close());

    expect(result.current.second.isActive).toBe(true);
  });

  it('shows the new first drawer when the shown first drawer closes', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.second.open());
    act(() => result.current.third.open());
    act(() => result.current.first.open());
    act(() => result.current.first.close());

    expect(result.current.second.isActive).toBe(true);
    expect(result.current.third.isOpen).toBe(true);
  });

  it('keeps showing the shown drawer when a background drawer closes', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.second.open());
    act(() => result.current.first.close());

    expect(result.current.first.isOpen).toBe(false);
    expect(result.current.second.isActive).toBe(true);
  });

  it('reports a drawer without a resolved extension as closed', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.unknown.open());

    expect(result.current.unknown.isOpen).toBe(false);
    expect(result.current.unknown.isActive).toBe(false);
  });

  it('opens a drawer once its extension resolves', () => {
    const { rerender, result } = renderAppDrawers();

    act(() => result.current.late.open());
    expect(result.current.late.isOpen).toBe(false);

    useResolvedExtensionsMock.mockReturnValue([
      [firstDrawer, secondDrawer, thirdDrawer, lateDrawer],
      true,
    ]);
    rerender();

    expect(result.current.late.isOpen).toBe(true);
    expect(result.current.late.isActive).toBe(true);
  });

  it('reports the shown drawer as active while the selected drawer is unresolved', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.unknown.open());

    expect(result.current.first.isOpen).toBe(true);
    expect(result.current.first.isActive).toBe(true);
  });

  it('keeps showing the shown drawer when an unresolved drawer is selected', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.second.open());
    act(() => result.current.unknown.open());

    expect(result.current.first.isActive).toBe(false);
    expect(result.current.second.isActive).toBe(true);
  });

  it('keeps the shown drawer when another closes while the selected one is unresolved', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.second.open());
    act(() => result.current.unknown.open());
    act(() => result.current.first.close());

    expect(result.current.second.isActive).toBe(true);
  });

  it('closes the shown drawer when toggled while the selected drawer is unresolved', () => {
    const { result } = renderAppDrawers();

    act(() => result.current.first.open());
    act(() => result.current.unknown.open());
    act(() => result.current.first.toggle());

    expect(result.current.first.isOpen).toBe(false);
  });
});
