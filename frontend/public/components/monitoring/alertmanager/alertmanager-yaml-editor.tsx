import type { FC } from 'react';
import { useState, memo } from 'react';
import { Alert, Content, ContentVariants, PageSection } from '@patternfly/react-core';
import * as _ from 'lodash';
import { useTranslation } from 'react-i18next';
import { NavBar } from '@console/internal/components/utils/horizontal-nav';
import { DocumentTitle } from '@console/shared/src/components/document-title/DocumentTitle';
import { PageHeading } from '@console/shared/src/components/heading/PageHeading';
import { safeYAMLToJS } from '@console/shared/src/utils/yaml';
import type { K8sResourceKind } from '../../../module/k8s';
import { breadcrumbsForGlobalConfig } from '../../cluster-settings/global-config';
import { AsyncComponent } from '../../utils/async';
import { useK8sWatchResource } from '../../utils/k8s-watch-hook';
import { StatusBox } from '../../utils/status-box';
import { patchAlertmanagerConfig, getAlertmanagerYAML } from './alertmanager-utils';

const EditAlertmanagerYAML = (props) => (
  <AsyncComponent
    {...props}
    loader={() => import('../../edit-yaml').then((c) => c.EditYAML)}
    create={false}
    genericYAML
  />
);

const AlertmanagerYAMLEditor: FC<AlertmanagerYAMLEditorProps> = ({ obj: secret }) => {
  const [errorMsg, setErrorMsg] = useState<string>();
  const [successMsg, setSuccessMsg] = useState<string>();
  const { t } = useTranslation('public');

  const save = (yaml: string) => {
    if (_.isEmpty(yaml)) {
      setErrorMsg('Alertmanager configuration cannot be empty.');
      setSuccessMsg('');
      return;
    }
    try {
      safeYAMLToJS(yaml, { swallowExceptions: false });
    } catch (e) {
      setErrorMsg(`Error parsing Alertmanager YAML: ${e}`);
      setSuccessMsg('');
      return;
    }
    patchAlertmanagerConfig(secret, yaml)
      .then(
        (newSecret) => {
          setSuccessMsg(
            `${newSecret.metadata.name} has been updated to version ${newSecret.metadata.resourceVersion}`,
          );
          setErrorMsg('');
        },
        (err) => {
          setErrorMsg(err.message);
          setSuccessMsg('');
        },
      )
      .catch(() => {});
  };

  const { yaml: alertmanagerYAML, errorMessage: loadErrorMsg } = getAlertmanagerYAML(secret);

  if (loadErrorMsg) {
    return (
      <Alert
        isInline
        className="co-alert co-alert--scrollable"
        variant="danger"
        title="An error occurred"
      >
        <div className="co-pre-line">{loadErrorMsg}</div>
      </Alert>
    );
  }

  return (
    <>
      <PageSection hasBodyWrapper={false} className="pf-v6-u-pb-0">
        <Content component={ContentVariants.p}>
          {t(
            'Update this YAML to configure Routes, Receivers, Groupings and other Alertmanager settings.',
          )}
        </Content>
      </PageSection>
      <EditAlertmanagerYAML onSave={save} obj={alertmanagerYAML}>
        {errorMsg && (
          <Alert
            isInline
            className="co-alert co-alert--scrollable"
            variant="danger"
            title="An error occurred"
          >
            <div className="co-pre-line">{errorMsg}</div>
          </Alert>
        )}
        {successMsg && (
          <Alert
            isInline
            className="co-alert"
            variant="success"
            title={successMsg}
            data-test="alert-success"
          />
        )}
      </EditAlertmanagerYAML>
    </>
  );
};

const AlertmanagerYAMLEditorWrapper = memo<AlertmanagerYAMLEditorWrapperProps>(
  ({ obj, ...props }) => {
    const { t } = useTranslation('public');
    return (
      <>
        <DocumentTitle>{t('Alerting')}</DocumentTitle>
        <StatusBox {...obj}>
          <AlertmanagerYAMLEditor {...props} obj={obj.data} />
        </StatusBox>
      </>
    );
  },
);

export const AlertmanagerYAML: FC<{}> = () => {
  const { t } = useTranslation('public');

  const configPath = 'alertmanagerconfig';
  const YAMLPath = 'alertmanageryaml';

  const breadcrumbs = breadcrumbsForGlobalConfig('Alertmanager', configPath);

  const [secret, loaded, loadError] = useK8sWatchResource({
    kind: 'Secret',
    name: 'alertmanager-main',
    namespace: 'openshift-monitoring',
    isList: false,
  });

  return (
    <>
      <PageHeading breadcrumbs={breadcrumbs} title={t('Alertmanager')} />
      <NavBar
        pages={[
          {
            name: t('Details'),
            href: configPath,
          },
          {
            name: t('YAML'),
            href: YAMLPath,
          },
        ]}
      />
      <AlertmanagerYAMLEditorWrapper obj={{ data: secret as K8sResourceKind, loaded, loadError }} />
    </>
  );
};

type AlertmanagerYAMLEditorWrapperProps = {
  obj?: {
    data?: K8sResourceKind;
    [key: string]: any;
  };
};

type AlertmanagerYAMLEditorProps = {
  obj?: K8sResourceKind;
  onCancel?: () => void;
};
