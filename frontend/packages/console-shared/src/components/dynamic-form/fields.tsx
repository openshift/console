import type { FC, ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
  AccordionContent,
  AccordionItem,
  AccordionToggle,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
} from '@patternfly/react-core';
import { css } from '@patternfly/react-styles';
import { getDefaultRegistry } from '@rjsf/core';
import type { FieldPathId, FieldProps, UiSchema } from '@rjsf/utils';
import { getUiOptions } from '@rjsf/utils';
import type { JSONSchema7 } from 'json-schema';
import * as _ from 'lodash';
import { useTranslation } from 'react-i18next';
import { ConfigureUpdateStrategy } from '@console/internal/components/modals/configure-update-strategy-modal';
import type { ConsoleSelectProps } from '@console/internal/components/utils/console-select';
import { ConsoleSelect } from '@console/internal/components/utils/console-select';
import { LinkifyExternal } from '@console/internal/components/utils/link';
import { SelectorInput } from '@console/internal/components/utils/selector-input';
import {
  NodeAffinity,
  PodAffinity,
} from '@console/operator-lifecycle-manager/src/components/descriptors/spec/affinity';
import { MatchExpressions } from '@console/operator-lifecycle-manager/src/components/descriptors/spec/match-expressions';
import { ResourceRequirements } from '@console/operator-lifecycle-manager/src/components/descriptors/spec/resource-requirements';
import { hasNoFields, isSinglePropertyObject, useSchemaDescription, useSchemaLabel } from './utils';

const { SchemaField } = getDefaultRegistry().fields;

const updateField = (onChange: FieldProps['onChange'], fieldPathId: FieldPathId, value: unknown) =>
  onChange(value, fieldPathId.path);

const Description = ({ id, description }) =>
  description ? (
    <span id={id} className="help-block">
      <LinkifyExternal>
        <div className="co-pre-line">{description}</div>
      </LinkifyExternal>
    </span>
  ) : null;

const DescriptionField: FC<FieldProps> = ({ id, description }) => (
  <Description id={id} description={description} />
);

export const FormField: FC<FormFieldProps> = ({
  children,
  id,
  defaultLabel,
  required,
  schema,
  uiSchema,
}) => {
  const { t } = useTranslation('console-shared');
  const [showLabel, label] = useSchemaLabel(schema, uiSchema, defaultLabel || t('Value'));
  return (
    <div id={`${id}_field`} className="form-group">
      {showLabel && label && (
        <label className={css('form-label', { 'co-required': required })} htmlFor={id}>
          {label}
        </label>
      )}
      {children}
    </div>
  );
};

export const FieldSet: FC<FieldSetProps> = ({
  children,
  defaultLabel,
  fieldPathId,
  required = false,
  schema,
  uiSchema,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [showLabel, label] = useSchemaLabel(schema, uiSchema, defaultLabel);
  const description = useSchemaDescription(schema, uiSchema);
  const onToggle = (e) => {
    e.preventDefault();
    setExpanded((current) => !current);
  };
  return showLabel && label ? (
    <div
      id={`${fieldPathId.$id}_field-group`}
      className="form-group co-dynamic-form__field-group"
      data-test="dynamic-form-field-group"
    >
      <AccordionItem isExpanded={expanded}>
        <AccordionToggle id={`${fieldPathId.$id}_accordion-toggle`} onClick={onToggle}>
          <label
            className={css({ 'co-required': required })}
            htmlFor={`${fieldPathId.$id}_accordion-content`}
          >
            {label}
          </label>
        </AccordionToggle>
        {description && (
          <Description id={`${fieldPathId.$id}_description`} description={description} />
        )}
        <AccordionContent id={`${fieldPathId.$id}_accordion-content`}>{children}</AccordionContent>
      </AccordionItem>
    </div>
  ) : (
    <>{children}</>
  );
};

export const ResourceRequirementsField: FC<FieldProps> = ({
  formData,
  fieldPathId,
  name,
  onChange,
  required,
  schema,
  uiSchema,
}) => {
  const { t } = useTranslation('console-shared');
  const onChangeLimitsCPU = useCallback(
    (cpu: string) =>
      updateField(onChange, fieldPathId, _.set(_.cloneDeep(formData), 'limits.cpu', cpu)),
    [onChange, fieldPathId, formData],
  );
  const onChangeLimitsMemory = useCallback(
    (memory: string) =>
      updateField(onChange, fieldPathId, _.set(_.cloneDeep(formData), 'limits.memory', memory)),
    [onChange, fieldPathId, formData],
  );
  const onChangeLimitsStorage = useCallback(
    (storage: string) =>
      updateField(
        onChange,
        fieldPathId,
        _.set(_.cloneDeep(formData), 'limits.ephemeral-storage', storage),
      ),
    [onChange, fieldPathId, formData],
  );
  const onChangeRequestsCPU = useCallback(
    (cpu: string) =>
      updateField(onChange, fieldPathId, _.set(_.cloneDeep(formData), 'requests.cpu', cpu)),
    [onChange, fieldPathId, formData],
  );
  const onChangeRequestsMemory = useCallback(
    (memory: string) =>
      updateField(onChange, fieldPathId, _.set(_.cloneDeep(formData), 'requests.memory', memory)),
    [onChange, fieldPathId, formData],
  );
  const onChangeRequestsStorage = useCallback(
    (storage: string) =>
      updateField(
        onChange,
        fieldPathId,
        _.set(_.cloneDeep(formData), 'requests.ephemeral-storage', storage),
      ),
    [onChange, fieldPathId, formData],
  );
  return (
    <FieldSet
      defaultLabel={name || t('Resource requirements')}
      fieldPathId={fieldPathId}
      required={required}
      schema={schema}
      uiSchema={uiSchema}
    >
      <DescriptionList id={fieldPathId.$id}>
        <DescriptionListGroup>
          <DescriptionListTerm>{t('Limits')}</DescriptionListTerm>
          <DescriptionListDescription>
            <ResourceRequirements
              cpu={formData?.limits?.cpu || ''}
              memory={formData?.limits?.memory || ''}
              storage={formData?.limits?.['ephemeral-storage'] || ''}
              onChangeCPU={onChangeLimitsCPU}
              onChangeMemory={onChangeLimitsMemory}
              onChangeStorage={onChangeLimitsStorage}
              path={`${fieldPathId.$id}.limits`}
            />
          </DescriptionListDescription>
        </DescriptionListGroup>
        <DescriptionListGroup>
          <DescriptionListTerm>{t('Requests')}</DescriptionListTerm>
          <DescriptionListDescription>
            <ResourceRequirements
              cpu={formData?.requests?.cpu || ''}
              memory={formData?.requests?.memory || ''}
              storage={formData?.requests?.['ephemeral-storage'] || ''}
              onChangeCPU={onChangeRequestsCPU}
              onChangeMemory={onChangeRequestsMemory}
              onChangeStorage={onChangeRequestsStorage}
              path={`${fieldPathId.$id}.requests`}
            />
          </DescriptionListDescription>
        </DescriptionListGroup>
      </DescriptionList>
    </FieldSet>
  );
};

export const UpdateStrategyField: FC<FieldProps> = ({
  formData,
  fieldPathId,
  name,
  onChange,
  required,
  schema,
  uiSchema,
}) => {
  const { t } = useTranslation('console-shared');
  const description = useSchemaDescription(
    schema,
    uiSchema,
    t('How should the pods be replaced when a new revision is created?'),
  );
  return (
    <FormField
      defaultLabel={name || t('Update strategy')}
      id={fieldPathId.$id}
      required={required}
      schema={schema}
      uiSchema={uiSchema}
    >
      <Description description={description} id={fieldPathId.$id} />
      <ConfigureUpdateStrategy
        showDescription={false}
        strategyType={formData?.type || 'RollingUpdate'}
        maxUnavailable={formData?.rollingUpdate?.maxUnavailable || ''}
        maxSurge={formData?.rollingUpdate?.maxSurge || ''}
        onChangeStrategyType={(type) =>
          updateField(onChange, fieldPathId, _.set(_.cloneDeep(formData), 'type', type))
        }
        onChangeMaxUnavailable={(maxUnavailable) =>
          updateField(
            onChange,
            fieldPathId,
            _.set(_.cloneDeep(formData), 'rollingUpdate.maxUnavailable', maxUnavailable),
          )
        }
        onChangeMaxSurge={(maxSurge) =>
          updateField(
            onChange,
            fieldPathId,
            _.set(_.cloneDeep(formData), 'rollingUpdate.maxSurge', maxSurge),
          )
        }
        replicas={1}
        uid={fieldPathId.$id}
      />
    </FormField>
  );
};

export const NodeAffinityField: FC<FieldProps> = ({
  formData,
  fieldPathId,
  name,
  onChange,
  required,
  schema,
  uiSchema,
}) => {
  const { t } = useTranslation('console-shared');
  return (
    <FieldSet
      defaultLabel={name || t('Node affinity')}
      fieldPathId={fieldPathId}
      required={required}
      schema={schema}
      uiSchema={uiSchema}
    >
      <NodeAffinity
        affinity={formData}
        onChange={(affinity) => updateField(onChange, fieldPathId, affinity)}
        uid={fieldPathId.$id}
      />
    </FieldSet>
  );
};
export const PodAffinityField: FC<FieldProps> = ({
  formData,
  fieldPathId,
  name,
  onChange,
  required,
  schema,
  uiSchema,
}) => {
  const { t } = useTranslation('console-shared');
  return (
    <FieldSet
      defaultLabel={name || t('Pod affinity')}
      fieldPathId={fieldPathId}
      required={required}
      schema={schema}
      uiSchema={uiSchema}
    >
      <PodAffinity
        affinity={formData}
        onChange={(affinity) => updateField(onChange, fieldPathId, affinity)}
        uid={fieldPathId.$id}
      />
    </FieldSet>
  );
};

const MatchExpressionsField: FC<FieldProps> = ({
  formData,
  fieldPathId,
  name,
  onChange,
  required,
  schema,
  uiSchema,
}) => {
  const { t } = useTranslation('console-shared');
  return (
    <FieldSet
      defaultLabel={name || t('Expressions')}
      fieldPathId={fieldPathId}
      required={required}
      schema={schema}
      uiSchema={uiSchema}
    >
      <MatchExpressions
        matchExpressions={formData}
        onChange={(v) => updateField(onChange, fieldPathId, v)}
        uid={fieldPathId.$id}
      />
    </FieldSet>
  );
};

const LabelsField: FC<FieldProps> = ({
  formData,
  fieldPathId,
  name,
  onChange,
  required,
  schema,
  uiSchema,
}) => (
  <FormField
    defaultLabel={name}
    id={fieldPathId.$id}
    required={required}
    schema={schema}
    uiSchema={uiSchema}
  >
    <SelectorInput
      inputProps={{ id: fieldPathId.$id }}
      onChange={(newValue) => updateField(onChange, fieldPathId, SelectorInput.objectify(newValue))}
      tags={SelectorInput.arrayify(formData)}
    />
  </FormField>
);

const DropdownField: FC<FieldProps> = ({
  formData,
  fieldPathId,
  name,
  onChange,
  schema,
  uiSchema = {},
}) => {
  const { t } = useTranslation('console-shared');
  const { items, title } = getUiOptions(uiSchema) as {
    items?: ConsoleSelectProps['items'];
    title?: string;
  };
  return (
    <ConsoleSelect
      id={fieldPathId.$id}
      key={fieldPathId.$id}
      title={t('Select {{title}}', { title: title || schema?.title || name })}
      selectedKey={formData}
      items={items ?? {}}
      onChange={(val) => updateField(onChange, fieldPathId, val)}
    />
  );
};

// Renders a selection UI for JSON Schema objects that use `maxProperties: 1` to express a
// discriminated union (e.g. ClusterSecretStore spec.provider). A dropdown lets the user pick
// exactly one active property; only that property's sub-form is shown, and onChange always emits
// an object with only the selected key — preventing multiple providers from being injected.
const SinglePropertyObjectField: FC<FieldProps> = (props) => {
  const { t } = useTranslation('console-shared');
  const { schema, formData = {}, onChange, fieldPathId, uiSchema, name, required = false } = props;
  const propertyNames = _.keys(schema.properties ?? {});

  // Prefer a key already present in formData; otherwise fall back to the first defined property.
  const initialKey =
    propertyNames.find((key) => !_.isUndefined(formData?.[key])) ?? propertyNames[0];
  const [selectedKey, setSelectedKey] = useState<string>(initialKey);

  const dropdownItems = _.fromPairs(propertyNames.map((key) => [key, key]));

  // On mount, if formData already contains more than one provider key (e.g. from alm-examples),
  // immediately normalize it to only the initialKey so stale keys are stripped before the user
  // interacts with the form.
  useEffect(() => {
    if (_.keys(formData).filter((k) => propertyNames.includes(k)).length > 1) {
      updateField(onChange, fieldPathId, { [initialKey]: formData[initialKey] ?? {} });
    }
    // Run only on mount — initialKey and propertyNames are stable for a given schema
    // eslint-disable-next-line react-hooks-js/exhaustive-deps
  }, []);

  const handleKeyChange = (newKey: string) => {
    setSelectedKey(newKey);
    // Clear all providers and initialise the newly selected one so its sub-form renders with
    // schema defaults rather than stale data from a previous selection.
    updateField(onChange, fieldPathId, { [newKey]: formData?.[newKey] ?? {} });
  };

  const handleSubFormChange: FieldProps['onChange'] = (newSubData) => {
    updateField(onChange, fieldPathId, { [selectedKey]: newSubData });
  };

  const selectedPropertySchema = (schema.properties?.[selectedKey] ?? {}) as JSONSchema7;
  const subFieldPathId = {
    $id: `${fieldPathId.$id}_${selectedKey}`,
    path: [...fieldPathId.path, selectedKey],
  };

  return (
    <FieldSet
      defaultLabel={name}
      fieldPathId={fieldPathId}
      required={required}
      schema={schema}
      uiSchema={uiSchema}
    >
      <ConsoleSelect
        id={`${fieldPathId.$id}_key`}
        title={t('Select {{title}}', { title: name || schema.title })}
        selectedKey={selectedKey}
        items={dropdownItems}
        onChange={handleKeyChange}
      />
      {!_.isEmpty(selectedPropertySchema) && (
        <SchemaField
          {...props}
          name={selectedKey}
          fieldPathId={subFieldPathId}
          schema={selectedPropertySchema}
          uiSchema={uiSchema?.[selectedKey] ?? {}}
          formData={formData?.[selectedKey]}
          onChange={handleSubFormChange}
          required={false}
        />
      )}
    </FieldSet>
  );
};

const CustomSchemaField: FC<FieldProps> = (props) => {
  // If the provided schema will not generate any form field elements, return null.
  // To check that, it's required to resolving definition references ($ref) in the
  // JSON schema as it is implemented in the origin SchemaField:
  // https://github.com/rjsf-team/react-jsonschema-form/blob/v2.5.1/packages/core/src/components/fields/SchemaField.js#L226-L244
  const {
    schema: fieldSchema,
    registry: { schemaUtils },
    formData,
    uiSchema,
  } = props;

  let resolvedSchema = fieldSchema;
  try {
    resolvedSchema = schemaUtils.retrieveSchema(fieldSchema, formData);
  } catch (error) {
    console.error('dynamic-form CustomSchemaField retrieveSchema error:', error);
  }

  if (hasNoFields(resolvedSchema, uiSchema)) {
    return null;
  }

  // Intercept objects that use maxProperties: 1 to express a single-choice discriminated union
  // (e.g. ClusterSecretStore spec.provider). Render a dedicated selection UI so that only the
  // chosen property is included in the form data instead of all properties with their defaults.
  if (isSinglePropertyObject(resolvedSchema)) {
    return <SinglePropertyObjectField {...props} schema={resolvedSchema} />;
  }

  return <SchemaField {...props} />;
};

const NullField = () => null;

export default {
  DescriptionField,
  DropdownField,
  LabelsField,
  MatchExpressionsField,
  NodeAffinityField,
  NullField,
  PodAffinityField,
  ResourceRequirementsField,
  SchemaField: CustomSchemaField,
  UpdateStrategyField,
};

type FormFieldProps = {
  id: string;
  defaultLabel?: string;
  required: boolean;
  schema: JSONSchema7;
  uiSchema: UiSchema;
  children?: ReactNode;
};

type FieldSetProps = Pick<FieldProps, 'fieldPathId' | 'required' | 'schema' | 'uiSchema'> & {
  defaultLabel?: string;
  children?: ReactNode;
};
