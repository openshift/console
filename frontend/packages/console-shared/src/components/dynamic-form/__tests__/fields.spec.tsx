import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JSONSchema7 } from 'json-schema';
import fields from '../fields';

const { SchemaField: CustomSchemaField } = fields;

jest.mock('@console/internal/components/modals/configure-update-strategy-modal', () => ({
  ConfigureUpdateStrategy: () => null,
}));
jest.mock('@console/operator-lifecycle-manager/src/components/descriptors/spec/affinity', () => ({
  NodeAffinity: () => null,
  PodAffinity: () => null,
}));
jest.mock(
  '@console/operator-lifecycle-manager/src/components/descriptors/spec/match-expressions',
  () => ({ MatchExpressions: () => null }),
);
jest.mock(
  '@console/operator-lifecycle-manager/src/components/descriptors/spec/resource-requirements',
  () => ({ ResourceRequirements: () => null }),
);
jest.mock('@console/internal/components/utils/selector-input', () => ({
  SelectorInput: () => null,
}));
jest.mock('@console/internal/components/utils/link', () => ({
  LinkifyExternal: ({ children }) => children,
}));
jest.mock('@console/internal/components/utils/console-select', () => ({
  ConsoleSelect: ({ onChange, selectedKey, items, title, id }) => (
    <select
      data-testid={id}
      aria-label={title}
      value={selectedKey}
      onChange={(e) => onChange(e.target.value)}
    >
      {Object.keys(items).map((key) => (
        <option key={key} value={key}>
          {key}
        </option>
      ))}
    </select>
  ),
}));
jest.mock('@rjsf/core', () => ({
  getDefaultRegistry: () => ({
    fields: {
      SchemaField: ({ schema, formData, onChange, name }) => {
        if (schema?.type === 'object' && schema?.properties) {
          return (
            <div data-testid={`schema-field-${name}`}>
              {Object.keys(schema.properties).map((propName) => (
                <input
                  key={propName}
                  data-testid={`input-${name}-${propName}`}
                  aria-label={`${name}.${propName}`}
                  defaultValue={formData?.[propName] ?? ''}
                  onChange={(e) => onChange({ ...(formData ?? {}), [propName]: e.target.value })}
                />
              ))}
            </div>
          );
        }
        return (
          <input
            data-testid={`schema-field-${name}`}
            aria-label={name}
            defaultValue={formData ?? ''}
            onChange={(e) => onChange(e.target.value)}
          />
        );
      },
    },
  }),
}));

const MULTI_PROVIDER_SCHEMA: JSONSchema7 = {
  type: 'object',
  maxProperties: 1,
  properties: {
    azurekv: {
      type: 'object',
      properties: {
        vaultUrl: { type: 'string' },
        tenantId: { type: 'string' },
      },
    },
    vault: {
      type: 'object',
      properties: {
        server: { type: 'string' },
        path: { type: 'string' },
      },
    },
    gcpsm: {
      type: 'object',
      properties: {
        projectID: { type: 'string' },
      },
    },
  },
};

const FIELD_PATH = ['root', 'spec', 'provider'];

const makeProps = (schema: JSONSchema7, formData: any = {}, onChange = jest.fn()) => ({
  schema,
  formData,
  onChange,
  onBlur: jest.fn(),
  onFocus: jest.fn(),
  fieldPathId: { $id: 'root_spec_provider', path: FIELD_PATH },
  uiSchema: {},
  name: 'provider',
  required: false,
  registry: {
    rootSchema: schema,
    definitions: {},
    fields: {},
    widgets: {},
    formContext: {},
    schemaUtils: {
      retrieveSchema: (s) => s,
    },
  },
  errorSchema: {},
  rawErrors: [],
  disabled: false,
  readonly: false,
  autofocus: false,
});

describe('SinglePropertyObjectField (via CustomSchemaField)', () => {
  it('renders a provider dropdown with all property names as options', () => {
    render(<CustomSchemaField {...makeProps(MULTI_PROVIDER_SCHEMA)} />);

    const select = screen.getByTestId('root_spec_provider_key') as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toEqual(expect.arrayContaining(['azurekv', 'vault', 'gcpsm']));
  });

  it('defaults to the first key when formData is empty', () => {
    render(<CustomSchemaField {...makeProps(MULTI_PROVIDER_SCHEMA, {})} />);

    const select = screen.getByTestId('root_spec_provider_key') as HTMLSelectElement;
    expect(select.value).toBe('azurekv');
  });

  it('initialises with the key already present in formData', () => {
    render(
      <CustomSchemaField
        {...makeProps(MULTI_PROVIDER_SCHEMA, { vault: { server: 'https://vault.example.com' } })}
      />,
    );

    const select = screen.getByTestId('root_spec_provider_key') as HTMLSelectElement;
    expect(select.value).toBe('vault');
  });

  it('shows sub-form fields only for the selected provider', () => {
    render(<CustomSchemaField {...makeProps(MULTI_PROVIDER_SCHEMA, {})} />);

    expect(screen.getByTestId('schema-field-azurekv')).toBeInTheDocument();
    expect(screen.queryByTestId('schema-field-vault')).toBeNull();
    expect(screen.queryByTestId('schema-field-gcpsm')).toBeNull();
  });

  it('calls onChange with only the new key when the provider selection changes', async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<CustomSchemaField {...makeProps(MULTI_PROVIDER_SCHEMA, {}, onChange)} />);

    const select = screen.getByTestId('root_spec_provider_key');
    await user.selectOptions(select, 'vault');

    expect(onChange).toHaveBeenCalledWith({ vault: {} }, FIELD_PATH);
    const [calledWith] = onChange.mock.calls[onChange.mock.calls.length - 1];
    expect(Object.keys(calledWith)).toEqual(['vault']);
  });

  it('switches the visible sub-form when a different provider is selected', async () => {
    const user = userEvent.setup();
    render(<CustomSchemaField {...makeProps(MULTI_PROVIDER_SCHEMA, {})} />);

    const select = screen.getByTestId('root_spec_provider_key');
    await user.selectOptions(select, 'gcpsm');

    expect(screen.getByTestId('schema-field-gcpsm')).toBeInTheDocument();
    expect(screen.queryByTestId('schema-field-azurekv')).toBeNull();
    expect(screen.queryByTestId('schema-field-vault')).toBeNull();
  });

  it('calls onChange with only the selected key when a sub-form field changes', async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(
      <CustomSchemaField
        {...makeProps(
          MULTI_PROVIDER_SCHEMA,
          { azurekv: { vaultUrl: 'https://my-vault.vault.azure.net' } },
          onChange,
        )}
      />,
    );

    const vaultUrlInput = screen.getByTestId('input-azurekv-vaultUrl');
    await user.clear(vaultUrlInput);
    await user.type(vaultUrlInput, 'https://updated.vault.azure.net');

    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(Object.keys(lastCall)).toEqual(['azurekv']);
    expect(lastCall.azurekv.vaultUrl).toBe('https://updated.vault.azure.net');
  });

  it('normalizes formData on mount when multiple provider keys are present', () => {
    const onChange = jest.fn();
    render(
      <CustomSchemaField
        {...makeProps(
          MULTI_PROVIDER_SCHEMA,
          {
            azurekv: { vaultUrl: 'https://azure.example' },
            vault: { server: 'https://vault.example' },
          },
          onChange,
        )}
      />,
    );

    expect(onChange).toHaveBeenCalledWith(
      { azurekv: { vaultUrl: 'https://azure.example' } },
      FIELD_PATH,
    );
  });

  it('does not render SinglePropertyObjectField for a normal object schema without maxProperties: 1', () => {
    const normalSchema: JSONSchema7 = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        value: { type: 'string' },
      },
    };
    render(<CustomSchemaField {...makeProps(normalSchema, {})} />);

    expect(screen.queryByTestId('root_spec_provider_key')).toBeNull();
  });
});
