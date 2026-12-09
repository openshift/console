import { Base64 } from 'js-base64';
import * as _ from 'lodash';
import { safeJSToYAML, safeYAMLToJS } from '@console/shared/src/utils/yaml';
import { SecretModel } from '../../../models';
import type { K8sResourceKind } from '../../../module/k8s';
import { k8sPatch } from '../../../module/k8s';
import type { AlertmanagerConfig } from './alertmanager-config';

// t('public~PagerDuty')
// t('public~Webhook')
// t('public~Email')
// t('public~Slack')
export const receiverTypes = Object.freeze({
  pagerduty_configs: 'PagerDuty',
  webhook_configs: 'Webhook',
  email_configs: 'Email',
  slack_configs: 'Slack',
});

export const getAlertmanagerYAML = (
  secret: K8sResourceKind,
): { yaml: string; errorMessage?: string } => {
  const alertManagerYaml = _.get(secret, ['data', 'alertmanager.yaml']);

  if (_.isEmpty(alertManagerYaml)) {
    return {
      yaml: '',
      errorMessage:
        'Error: alertmanager.yaml not found in Secret "alertmanager-main", in namespace "openshift-monitoring"',
    };
  }

  try {
    const yaml = Base64.decode(alertManagerYaml);
    return { yaml };
  } catch (e) {
    return { yaml: '', errorMessage: `Error decoding alertmanager.yaml: ${e}` };
  }
};

export const getAlertmanagerConfig = (
  secret: K8sResourceKind,
): { config: AlertmanagerConfig; errorMessage?: string } => {
  const parsedAlertmanagerYAML = getAlertmanagerYAML(secret);
  try {
    const config = safeYAMLToJS<AlertmanagerConfig>(parsedAlertmanagerYAML.yaml, {
      swallowExceptions: false,
    });
    return { config, errorMessage: parsedAlertmanagerYAML.errorMessage };
  } catch (e) {
    return { config: null, errorMessage: `Error loading alertmanager.yaml: ${e}` };
  }
};

export const patchAlertmanagerConfig = (
  secret: K8sResourceKind,
  yaml: object | string,
): Promise<any> => {
  const yamlString = _.isObject(yaml) ? safeJSToYAML(yaml) : String(yaml);
  const yamlEncodedString = Base64.encode(yamlString);
  const patch = [{ op: 'replace', path: '/data/alertmanager.yaml', value: yamlEncodedString }];
  return k8sPatch(SecretModel, secret, patch);
};
