import type { FC, ReactNode } from 'react';
import { Suspense, useContext, useEffect, useState } from 'react';
import {
  Drawer,
  DrawerActions,
  DrawerCloseButton,
  DrawerContent,
  DrawerContentBody,
  DrawerHead,
  DrawerPanelBody,
  DrawerPanelContent,
  Tab,
  TabContent,
  Tabs,
  TabTitleText,
  Title,
} from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import type { AppDrawer } from '@console/dynamic-plugin-sdk/src/extensions/app-drawer';
import { ErrorBoundaryInline } from '@console/shared/src/components/error/fallbacks/ErrorBoundaryInline';
import { AppDrawerContext } from '@console/shared/src/hooks/useAppDrawer';
import './AppDrawerHost.scss';

interface AppDrawerHostProps {
  children: ReactNode;
}

type PanelSizing = Pick<AppDrawer['properties'], 'defaultSize' | 'isResizable' | 'minSize'>;

const getPanelId = (drawerId: string) => `co-app-drawer-panel-${drawerId}`;

// Lets components such as charts reflow to the new width of the page content
const notifyLayoutChange = () => window.dispatchEvent(new Event('sidebar_toggle'));

/**
 * Renders app-level side panels contributed via the `console.app/drawer` extension as a
 * PatternFly Drawer wrapping the Console page, using the open state from `AppDrawerProvider`. When
 * more than one app drawer is open, the drawer shows them as tabs.
 */
export const AppDrawerHost: FC<AppDrawerHostProps> = ({ children }) => {
  const { t } = useTranslation('console-app');
  const { activeDrawerId, openDrawers, setDrawerOpen } = useContext(AppDrawerContext);

  const [firstDrawer] = openDrawers;
  const activeDrawer = openDrawers.find((drawer) => drawer.properties.id === activeDrawerId);
  const isExpanded = !!activeDrawer;
  const isTabbed = openDrawers.length > 1;

  // Keep the sizing of the drawer that opened the panel until all drawers close, so that opening,
  // switching or closing tabs doesn't resize the panel
  const [frozenSizing, setFrozenSizing] = useState<PanelSizing>();
  if (firstDrawer && !frozenSizing) {
    const { defaultSize, isResizable, minSize } = firstDrawer.properties;
    setFrozenSizing({ defaultSize, isResizable, minSize });
  }
  if (!firstDrawer && frozenSizing) {
    setFrozenSizing(undefined);
  }
  const panelSizing = frozenSizing ?? firstDrawer?.properties;

  useEffect(() => {
    // Wait for the drawer animation to finish
    const timeout = setTimeout(notifyLayoutChange, 250);
    return () => clearTimeout(timeout);
  }, [isExpanded]);

  const panelContent = isExpanded ? (
    <DrawerPanelContent
      data-test="app-drawer"
      defaultSize={panelSizing.defaultSize}
      isResizable={panelSizing.isResizable ?? true}
      minSize={panelSizing.minSize}
      onResize={notifyLayoutChange}
      resizeAriaLabel={t('Resize')}
    >
      <DrawerHead className="co-app-drawer__head">
        {isTabbed ? (
          <Tabs
            activeKey={activeDrawerId}
            aria-label={t('Side panels')}
            onClose={(_event, eventKey) => setDrawerOpen(String(eventKey), false)}
            onSelect={(_event, eventKey) => setDrawerOpen(String(eventKey), true)}
          >
            {openDrawers.map(({ properties: { id, label } }) => (
              <Tab
                closeButtonAriaLabel={t('Close {{label}}', { label })}
                eventKey={id}
                key={id}
                tabContentId={getPanelId(id)}
                title={<TabTitleText>{label}</TabTitleText>}
              />
            ))}
          </Tabs>
        ) : (
          <>
            <Title headingLevel="h2">{activeDrawer.properties.label}</Title>
            <DrawerActions>
              <DrawerCloseButton
                aria-label={t('Close')}
                onClick={() => setDrawerOpen(activeDrawerId, false)}
              />
            </DrawerActions>
          </>
        )}
      </DrawerHead>
      <DrawerPanelBody className="co-app-drawer__body" hasNoPadding>
        {openDrawers.map(({ properties: { id, label, panel: Panel } }) => (
          <TabContent
            // TabContent always applies tab panel semantics, which only fit when tabs are shown
            aria-label={isTabbed ? label : undefined}
            aria-labelledby={undefined}
            className="co-app-drawer__panel"
            hidden={id !== activeDrawerId}
            id={getPanelId(id)}
            key={id}
            role={isTabbed ? 'tabpanel' : undefined}
            tabIndex={isTabbed ? 0 : undefined}
          >
            <ErrorBoundaryInline>
              <Suspense fallback={null}>
                <Panel />
              </Suspense>
            </ErrorBoundaryInline>
          </TabContent>
        ))}
      </DrawerPanelBody>
    </DrawerPanelContent>
  ) : null;

  return (
    <Drawer isExpanded={isExpanded} isInline id="co-app-drawer">
      <DrawerContent panelContent={panelContent}>
        <DrawerContentBody>{children}</DrawerContentBody>
      </DrawerContent>
    </Drawer>
  );
};
