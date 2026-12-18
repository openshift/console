import { createContext, useCallback, useContext, useMemo } from 'react';
import type { AppDrawer } from '@console/dynamic-plugin-sdk/src/extensions/app-drawer';
import type { UseAppDrawer } from '@console/dynamic-plugin-sdk/src/extensions/console-types';
import type { ResolvedExtension } from '@console/dynamic-plugin-sdk/src/types';

export interface AppDrawerContextValue {
  /** Id of the open drawer that is currently shown. */
  activeDrawerId?: string;
  /** Resolved extensions of the drawers that are currently open, in the order they were opened. */
  openDrawers: ResolvedExtension<AppDrawer>[];
  /** Opens and shows, or closes, the drawer with the given id. */
  setDrawerOpen: (id: string, open: boolean) => void;
}

export const AppDrawerContext = createContext<AppDrawerContextValue>({
  openDrawers: [],
  setDrawerOpen: (id) => {
    console.warn(`useAppDrawer('${id}') was called outside of AppDrawerProvider and has no effect`);
  },
});

export const useAppDrawer: UseAppDrawer = (id) => {
  const { activeDrawerId, openDrawers, setDrawerOpen } = useContext(AppDrawerContext);
  const isOpen = openDrawers.some((drawer) => drawer.properties.id === id);
  const isActive = activeDrawerId === id;

  const open = useCallback(() => setDrawerOpen(id, true), [id, setDrawerOpen]);
  const close = useCallback(() => setDrawerOpen(id, false), [id, setDrawerOpen]);
  // Toggling a drawer that is open in a background tab shows it instead of closing it
  const toggle = useCallback(() => setDrawerOpen(id, !isActive), [id, isActive, setDrawerOpen]);

  return useMemo(
    () => ({ close, isActive, isOpen, open, toggle }),
    [close, isActive, isOpen, open, toggle],
  );
};
