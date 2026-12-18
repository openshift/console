import { openAPItoJSONSchema } from '../openapi-to-json-schema';

const getDefinitions = () => ({
  'io.cert-manager.v1.CertificateRequest': {
    type: 'object',
    'x-kubernetes-group-version-kind': [
      { group: 'cert-manager.io', version: 'v1', kind: 'CertificateRequest' },
    ],
    properties: {
      apiVersion: { type: 'string', description: 'APIVersion defines the versioned schema.' },
      kind: { type: 'string', description: 'Kind is a string value.' },
      spec: { type: 'object' },
    },
  },
  'io.k8s.apimachinery.pkg.apis.meta.v1.DeleteOptions': {
    type: 'object',
    'x-kubernetes-group-version-kind': [
      { group: '', version: 'v1', kind: 'DeleteOptions' },
      { group: 'apps', version: 'v1', kind: 'DeleteOptions' },
    ],
    properties: {
      kind: { type: 'string', enum: ['DeleteOptions'] },
    },
  },
  'io.k8s.api.core.v1.PodSpec': {
    type: 'object',
    properties: {
      kind: { type: 'string' },
    },
  },
});

describe('openAPItoJSONSchema', () => {
  it('returns null without definitions', () => {
    expect(openAPItoJSONSchema(null)).toBeNull();
  });

  it('adds the group/version/kind values as enums and refs every definition', () => {
    const schema = openAPItoJSONSchema(getDefinitions());
    const certificateRequest = schema.definitions['io.cert-manager.v1.CertificateRequest'];

    expect(certificateRequest.properties.apiVersion).toEqual({
      type: 'string',
      description: 'APIVersion defines the versioned schema.',
      enum: ['cert-manager.io/v1'],
    });
    expect(certificateRequest.properties.kind.enum).toEqual(['CertificateRequest']);
    expect(schema.oneOf).toEqual([
      { $ref: '#/definitions/io.cert-manager.v1.CertificateRequest' },
      { $ref: '#/definitions/io.k8s.apimachinery.pkg.apis.meta.v1.DeleteOptions' },
      { $ref: '#/definitions/io.k8s.api.core.v1.PodSpec' },
    ]);
  });

  it('lists each value once, keeping existing enum values', () => {
    const schema = openAPItoJSONSchema(getDefinitions());
    const deleteOptions = schema.definitions['io.k8s.apimachinery.pkg.apis.meta.v1.DeleteOptions'];

    expect(deleteOptions.properties.kind.enum).toEqual(['DeleteOptions']);
    expect(deleteOptions.properties.apiVersion.enum).toEqual(['v1', 'apps/v1']);
  });

  it('does not add the values again when the same definitions are converted again', () => {
    // the YAML editor converts the cached swagger definitions on every mount
    const definitions = getDefinitions();

    openAPItoJSONSchema(definitions);
    openAPItoJSONSchema(definitions);
    const schema = openAPItoJSONSchema(definitions);

    const certificateRequest = schema.definitions['io.cert-manager.v1.CertificateRequest'];
    expect(certificateRequest.properties.kind.enum).toEqual(['CertificateRequest']);
    expect(certificateRequest.properties.apiVersion.enum).toEqual(['cert-manager.io/v1']);
    expect(definitions['io.cert-manager.v1.CertificateRequest'].properties.kind).toEqual({
      type: 'string',
      description: 'Kind is a string value.',
      enum: ['CertificateRequest'],
    });
  });

  it('leaves definitions without group/version/kind alone', () => {
    const schema = openAPItoJSONSchema(getDefinitions());

    expect(schema.definitions['io.k8s.api.core.v1.PodSpec'].properties).toEqual({
      kind: { type: 'string' },
    });
  });
});
