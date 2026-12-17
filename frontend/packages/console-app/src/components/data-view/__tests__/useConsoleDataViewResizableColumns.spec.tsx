import type { MouseEvent, ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { UserPreferenceProvider } from '@console/app/src/providers/user-preferences/UserPreferenceContext';
import type { ConsoleDataViewColumn } from '@console/dynamic-plugin-sdk/src/extensions/console-types';
import { useK8sWatchResource } from '@console/internal/components/utils/k8s-watch-hook';
import type { ConfigMapKind } from '@console/internal/module/k8s/types';
import { useConsoleSelector } from '@console/shared/src/hooks/useConsoleSelector';
import {
  updateConfigMap,
  USER_SETTING_CONFIGMAP_NAMESPACE,
} from '@console/shared/src/utils/user-settings';
import { useConsoleDataViewResizableColumns } from '../useConsoleDataViewResizableColumns';

jest.mock('@console/internal/components/utils/k8s-watch-hook', () => ({
  useK8sWatchResource: jest.fn(),
}));

jest.mock('@console/shared/src/hooks/useConsoleSelector', () => ({
  useConsoleSelector: jest.fn(),
}));

jest.mock('@console/shared/src/utils/user-settings', () => ({
  ...jest.requireActual('@console/shared/src/utils/user-settings'),
  createConfigMap: jest.fn(),
  updateConfigMap: jest.fn(),
}));

const useK8sWatchResourceMock = useK8sWatchResource as jest.Mock;
const useConsoleSelectorMock = useConsoleSelector as jest.Mock;
const updateConfigMapMock = updateConfigMap as jest.Mock;

interface PendingPatch {
  key: string;
  value: string;
  resolve: (configMap: ConfigMapKind) => void;
}

const columns: ConsoleDataViewColumn<unknown>[] = [
  { id: 'status', title: 'Status', props: { style: { width: 100 } } },
  { id: 'ready', title: 'Ready', props: { style: { width: 80 } } },
];

const wrapper = ({ children }: { children: ReactNode }) => (
  <UserPreferenceProvider>{children}</UserPreferenceProvider>
);

const renderColumns = () =>
  renderHook(
    () => useConsoleDataViewResizableColumns({ columns, tableID: 'pods', isResizable: true }),
    {
      wrapper,
    },
  );

const getWidth = (result: { current: { columns: ConsoleDataViewColumn<unknown>[] } }, id: string) =>
  result.current.columns.find((column) => column.id === id)?.resizableProps?.width;

describe('useConsoleDataViewResizableColumns', () => {
  let pendingPatches: PendingPatch[];
  let serverConfigMap: ConfigMapKind;

  const configMapAt = (
    resourceVersion: number,
    data: { [key: string]: string },
  ): ConfigMapKind => ({
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: {
      // SHA-256 of 'testuser'
      name: 'user-settings-ae5deb822e0d71992900471a7199d0d95b8e7c9d05c40a8245a281fd2c1d6684',
      namespace: USER_SETTING_CONFIGMAP_NAMESPACE,
      resourceVersion: String(resourceVersion),
    },
    data,
  });

  const applyNextPatch = async () => {
    const patch = pendingPatches.shift();
    serverConfigMap = configMapAt(Number(serverConfigMap.metadata.resourceVersion) + 1, {
      ...serverConfigMap.data,
      [patch.key]: patch.value,
    });
    const acknowledged = serverConfigMap;
    await act(async () => {
      patch.resolve(acknowledged);
    });
  };

  const applyAllPatches = async () => {
    while (pendingPatches.length) {
      // eslint-disable-next-line no-await-in-loop
      await applyNextPatch();
    }
  };

  beforeEach(() => {
    jest.resetAllMocks();
    pendingPatches = [];
    serverConfigMap = configMapAt(10, {});
    useConsoleSelectorMock.mockImplementation((selector) =>
      selector({ sdkCore: { user: { uid: 'foo', username: 'testuser' } } }),
    );
    updateConfigMapMock.mockImplementation(
      (_configMap: ConfigMapKind, key: string, value: string) =>
        new Promise<ConfigMapKind>((resolve) => {
          pendingPatches.push({ key, value, resolve });
        }),
    );
    useK8sWatchResourceMock.mockImplementation(() => [serverConfigMap, true, null]);
  });

  it('keeps the final width of a column resized several times before another column, including after a remount', async () => {
    const { result, rerender, unmount } = renderColumns();
    const resize = (id: string, width: number) =>
      act(() => {
        const column = result.current.columns.find((current) => current.id === id);
        column.resizableProps.onResize({} as MouseEvent<HTMLDivElement>, id, width);
      });

    resize('status', 110);
    resize('status', 120);
    resize('status', 130);

    // Only the first write has reached the watch so far.
    await applyNextPatch();
    rerender();

    resize('ready', 90);
    resize('ready', 100);
    await applyAllPatches();
    rerender();

    expect(getWidth(result, 'status')).toBe(130);
    expect(getWidth(result, 'ready')).toBe(100);

    unmount();
    const { result: remounted } = renderColumns();
    expect(getWidth(remounted, 'status')).toBe(130);
    expect(getWidth(remounted, 'ready')).toBe(100);
  });
});
