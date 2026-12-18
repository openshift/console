import type { FC, ReactNode } from 'react';
import { useCallback, useMemo, useState } from 'react';
import { useResolvedExtensions } from '@console/dynamic-plugin-sdk/src/api/useResolvedExtensions';
import type { AppDrawer } from '@console/dynamic-plugin-sdk/src/extensions/app-drawer';
import { isAppDrawer } from '@console/dynamic-plugin-sdk/src/extensions/app-drawer';
import { AppDrawerContext } from '@console/shared/src/hooks/useAppDrawer';

interface AppDrawerProviderProps {
  children: ReactNode;
}

interface AppDrawerState {
  activeDrawerId?: string;
  openDrawerIds: string[];
}

const openDrawer = (state: AppDrawerState, id: string): AppDrawerState => {
  const isOpen = state.openDrawerIds.includes(id);
  if (isOpen && state.activeDrawerId === id) {
    return state;
  }
  return {
    activeDrawerId: id,
    openDrawerIds: isOpen ? state.openDrawerIds : [...state.openDrawerIds, id],
  };
};

const closeDrawer = (state: AppDrawerState, id: string): AppDrawerState => {
  const index = state.openDrawerIds.indexOf(id);
  if (index === -1) {
    return state;
  }
  const openDrawerIds = state.openDrawerIds.filter((openId) => openId !== id);
  // Closing the shown drawer shows the tab before it, or the new first tab
  const activeDrawerId =
    state.activeDrawerId === id ? openDrawerIds[Math.max(index - 1, 0)] : state.activeDrawerId;
  return { activeDrawerId, openDrawerIds };
};

/**
 * Owns the open state of app drawers shared through `useAppDrawer`. Rendered separately from
 * `AppDrawerHost`, above the modal, overlay and plugin context providers, so that code rendered by
 * those providers can also control app drawers.
 */
export const AppDrawerProvider: FC<AppDrawerProviderProps> = ({ children }) => {
  const [drawers] = useResolvedExtensions<AppDrawer>(isAppDrawer);
  const [{ activeDrawerId, openDrawerIds }, setDrawerState] = useState<AppDrawerState>({
    openDrawerIds: [],
  });
  const [lastShownDrawerId, setLastShownDrawerId] = useState<string>();

  const setDrawerOpen = useCallback((id: string, open: boolean) => {
    setDrawerState((prev) => (open ? openDrawer(prev, id) : closeDrawer(prev, id)));
  }, []);

  // Drawers without a resolved extension stay closed until their extension resolves
  const openDrawers = useMemo(
    () =>
      openDrawerIds
        .map((id) => drawers.find((drawer) => drawer.properties.id === id))
        .filter(Boolean),
    [drawers, openDrawerIds],
  );
  // Keep showing the previously shown drawer while the selected one is unresolved
  const shownDrawerId =
    [activeDrawerId, lastShownDrawerId].find((id) =>
      openDrawers.some((drawer) => drawer.properties.id === id),
    ) ?? openDrawers[0]?.properties.id;
  if (shownDrawerId !== lastShownDrawerId) {
    setLastShownDrawerId(shownDrawerId);
  }

  const contextValue = useMemo(
    () => ({ activeDrawerId: shownDrawerId, openDrawers, setDrawerOpen }),
    [openDrawers, setDrawerOpen, shownDrawerId],
  );

  return <AppDrawerContext.Provider value={contextValue}>{children}</AppDrawerContext.Provider>;
};
