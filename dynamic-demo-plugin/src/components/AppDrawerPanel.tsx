import type { FC } from 'react';
import { AlertVariant, Button, DrawerPanelBody } from '@patternfly/react-core';
import { useToast } from '@openshift-console/dynamic-plugin-sdk';
import { useTranslation } from 'react-i18next';

export const DEMO_APP_DRAWER_ID = 'console-demo-plugin-drawer';

export const DemoAppDrawerPanel: FC = () => {
  const { t } = useTranslation('plugin__console-demo-plugin');
  return (
    <DrawerPanelBody data-test="demo-app-drawer-panel">
      {t('This side panel is contributed by the demo plugin.')}
    </DrawerPanelBody>
  );
};

export const DemoAppDrawerHeaderActions: FC = () => {
  const { t } = useTranslation('plugin__console-demo-plugin');
  const toast = useToast();
  const sayHello = () =>
    toast.addToast({
      content: t('Hello from the demo app drawer'),
      dismissible: true,
      timeout: true,
      title: t('Demo app drawer'),
      variant: AlertVariant.info,
    });
  return (
    <Button onClick={sayHello} variant="link">
      {t('Say hello')}
    </Button>
  );
};
