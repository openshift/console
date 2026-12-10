import type { FC } from 'react';
import { JSONPath } from 'jsonpath-plus';
import type { CRDAdditionalPrinterColumn, K8sResourceKind } from '@console/internal/module/k8s';
import { Timestamp } from '@console/shared/src/components/datetime/Timestamp';
import { DASH } from '../../constants/ui';

const isRenderablePrimitive = (item: unknown): item is string | number =>
  typeof item === 'string' || typeof item === 'number';

export const AdditionalPrinterColumnValue: FC<AdditionalPrinterColumnValueProps> = ({
  col,
  obj,
}) => {
  const value = JSONPath({
    path: col.jsonPath.replace(/^\./, ''),
    json: obj,
    wrap: false,
  });

  if (col.type === 'date') {
    // Filter expressions (e.g. conditions[?(@.type=="Ready")]) return a single-element array.
    const date = Array.isArray(value) && value.length === 1 ? value[0] : value;
    return <Timestamp timestamp={typeof date === 'string' ? date : undefined} />;
  }

  switch (typeof value) {
    case 'boolean':
    case 'number':
      return value.toString();
    case 'string':
      return value || DASH;
    case 'object':
      if (value === null) {
        return DASH;
      }
      if (
        (col.jsonPath.includes('status.conditions') || col.jsonPath.includes('status.history')) &&
        Array.isArray(value) &&
        value.every(isRenderablePrimitive)
      ) {
        return value;
      }
      return JSON.stringify(value);
    default:
      return DASH;
  }
};

type AdditionalPrinterColumnValueProps = {
  col: CRDAdditionalPrinterColumn;
  obj: K8sResourceKind;
};
