import { saveAs } from 'file-saver';
import type { K8sResourceKind } from '@console/dynamic-plugin-sdk/src';
import { safeYAMLToJS } from '../../utils/yaml';

export const downloadYaml = (data: BlobPart) => {
  const blob = new Blob([data], { type: 'text/yaml;charset=utf-8' });
  let filename = 'k8s-object.yaml';
  try {
    const obj = safeYAMLToJS<K8sResourceKind>(String(data), { swallowExceptions: false });
    if (obj.kind) {
      filename = `${obj.kind.toLowerCase()}-${obj.metadata.name}.yaml`;
    }
  } catch (e) {
    console.error('Could not parse YAML file:', e);
  }
  saveAs(blob, filename);
};
