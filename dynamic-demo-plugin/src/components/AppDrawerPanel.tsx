import type { FC, ReactNode } from 'react';
import { Card, CardBody } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';

export const DEMO_APP_DRAWER_ID = 'console-demo-plugin-drawer';
export const DEMO_SECOND_APP_DRAWER_ID = 'console-demo-plugin-second-drawer';
export const DEMO_THIRD_APP_DRAWER_ID = 'console-demo-plugin-third-drawer';

interface DemoAppDrawerBodyProps {
  children: ReactNode;
  dataTest: string;
}

const DemoAppDrawerBody: FC<DemoAppDrawerBodyProps> = ({ children, dataTest }) => (
  <div className="pf-v6-u-p-md" data-test={dataTest}>
    <Card>
      <CardBody>{children}</CardBody>
    </Card>
  </div>
);

export const DemoAppDrawerPanel: FC = () => {
  const { t } = useTranslation('plugin__console-demo-plugin');
  return (
    <DemoAppDrawerBody dataTest="demo-app-drawer-panel">
      {t('This side panel is contributed by the demo plugin.')}
    </DemoAppDrawerBody>
  );
};

export const DemoSecondAppDrawerPanel: FC = () => {
  const { t } = useTranslation('plugin__console-demo-plugin');
  return (
    <DemoAppDrawerBody dataTest="demo-second-app-drawer-panel">
      {t('This second side panel is also contributed by the demo plugin.')}
    </DemoAppDrawerBody>
  );
};

export const DemoThirdAppDrawerPanel: FC = () => {
  const { t } = useTranslation('plugin__console-demo-plugin');
  return (
    <DemoAppDrawerBody dataTest="demo-third-app-drawer-panel">
      {t('This third side panel is also contributed by the demo plugin.')}
    </DemoAppDrawerBody>
  );
};
