import {
  Banner,
  Checkbox,
  Field,
  Input,
  ListEditor,
  NumberInput,
  ResetToDefault,
  SegmentedControl,
  Select,
  Toggletip,
  sameValue,
  type ResetToDefaultProps,
} from '@petalbot/ui-sdk';
import { offeredChoices, useChoices } from '@petalbot/ui-sdk/host';
import { isJson, type FieldSpec, type FormValues } from './schema.ts';
import styles from './settings.module.css';

export interface SchemaFormProps {
  readonly fields: readonly FieldSpec[];
  readonly values: FormValues;
  /** 'a.b' -> message */
  readonly errors: ReadonlyMap<string, string>;
  readonly onChange: (path: readonly string[], value: unknown) => void;
  readonly disabled?: boolean;
}

export function SchemaForm({
  fields,
  values,
  errors,
  onChange,
  disabled = false,
}: SchemaFormProps) {
  return (
    <div className={styles.fields}>
      {fields.map((field) => (
        <FieldControl
          key={field.key}
          field={field}
          value={values[field.key]}
          errors={errors}
          onChange={onChange}
          disabled={disabled}
        />
      ))}
    </div>
  );
}

function labelOf(field: FieldSpec): string {
  return field.required || field.hasDefault ? field.label : `${field.label} (optional)`;
}

/**
 * "Changed" and "Reset to default" for a field with a declared default (a read-only form gets
 * only the tag). Resetting changes the draft; Save stores it.
 */
function resetOf(
  field: FieldSpec,
  value: unknown,
  disabled: boolean,
  onChange: (path: readonly string[], value: unknown) => void,
): ResetToDefaultProps | undefined {
  if (!field.hasDefault || field.kind === 'object' || field.kind === 'unsupported') {
    return undefined;
  }
  const changed = value !== undefined && !sameValue(value, field.defaultValue);
  return disabled
    ? { changed }
    : {
        changed,
        onReset: () => {
          onChange(field.path, field.defaultValue);
        },
      };
}

type FieldProps = Omit<Parameters<typeof Field>[0], 'children'>;

interface ControlProps {
  readonly field: FieldSpec;
  readonly value: unknown;
  readonly errors: ReadonlyMap<string, string>;
  readonly onChange: (path: readonly string[], value: unknown) => void;
  readonly disabled: boolean;
}

function FieldControl({ field, value, errors, onChange, disabled }: ControlProps) {
  const error = errors.get(field.path.join('.'));
  const reset = resetOf(field, value, disabled, onChange);
  const fieldProps: FieldProps = {
    label: labelOf(field),
    ...(field.info === undefined ? {} : { info: field.info }),
    ...(error === undefined ? {} : { error }),
    ...(reset === undefined ? {} : { reset }),
  };
  switch (field.kind) {
    case 'string':
      return (
        <Field {...fieldProps}>
          <Input
            type={field.format === 'email' ? 'email' : field.format === 'uri' ? 'url' : 'text'}
            value={typeof value === 'string' ? value : ''}
            disabled={disabled}
            onChange={(event) => {
              const text = event.target.value;
              onChange(field.path, text === '' && !field.required ? undefined : text);
            }}
          />
        </Field>
      );
    case 'number':
      return (
        <Field {...fieldProps}>
          <NumberInput
            className={styles.number}
            value={typeof value === 'number' ? value : undefined}
            disabled={disabled}
            {...(field.unit === undefined ? {} : { unit: field.unit })}
            onChange={(next) => {
              onChange(field.path, next);
            }}
          />
        </Field>
      );
    case 'boolean':
      return (
        <div className={styles.check}>
          <div className={styles.checkRow}>
            <Checkbox
              label={field.label}
              checked={value === true}
              disabled={disabled}
              onCheckedChange={(checked) => {
                onChange(field.path, checked);
              }}
            />
            {field.info === undefined ? null : (
              <Toggletip label={`About ${field.label}`}>{field.info}</Toggletip>
            )}
            {reset === undefined ? null : <ResetToDefault {...reset} />}
          </div>
          {error === undefined ? null : <p className={styles.error}>{error}</p>}
        </div>
      );
    case 'enum': {
      if (
        field.options.length >= 2 &&
        field.options.length <= 4 &&
        (typeof value === 'string' || typeof value === 'number')
      ) {
        return (
          <Field {...fieldProps}>
            <SegmentedControl
              label={field.label}
              options={field.options.map((option) => ({
                value: String(option),
                label: String(option),
              }))}
              value={String(value)}
              disabled={disabled}
              onChange={(next) => {
                onChange(
                  field.path,
                  field.options.find((option) => String(option) === next),
                );
              }}
            />
          </Field>
        );
      }
      const blank = value === undefined ? [{ value: '', label: '-' }] : [];
      return (
        <Field {...fieldProps}>
          <Select
            options={[
              ...blank,
              ...field.options.map((option) => ({ value: String(option), label: String(option) })),
            ]}
            value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
            disabled={disabled}
            onChange={(event) => {
              onChange(
                field.path,
                field.options.find((option) => String(option) === event.target.value),
              );
            }}
          />
        </Field>
      );
    }
    case 'choice':
      return (
        <ChoiceControl
          field={field}
          value={value}
          fieldProps={fieldProps}
          disabled={disabled}
          onChange={onChange}
        />
      );
    case 'list':
      return (
        <ListControl
          field={field}
          value={value}
          fieldProps={fieldProps}
          disabled={disabled}
          onChange={onChange}
        />
      );
    case 'object':
      return (
        <fieldset className={styles.fieldset} disabled={disabled}>
          <legend className={styles.legend}>
            {field.label}
            {field.info === undefined ? null : (
              <Toggletip label={`About ${field.label}`}>{field.info}</Toggletip>
            )}
          </legend>
          <SchemaForm
            fields={field.fields}
            values={isJson(value) ? value : {}}
            errors={errors}
            onChange={onChange}
            disabled={disabled}
          />
        </fieldset>
      );
    case 'unsupported':
      return (
        <Banner>
          {field.label} can&apos;t be edited here ({field.reason}).
        </Banner>
      );
  }
}

function ListControl({
  field,
  value,
  fieldProps,
  disabled,
  onChange,
}: {
  readonly field: Extract<FieldSpec, { kind: 'list' }>;
  readonly value: unknown;
  readonly fieldProps: FieldProps;
  readonly disabled: boolean;
  readonly onChange: (path: readonly string[], value: unknown) => void;
}) {
  const items = Array.isArray(value) ? value.map(String) : [];
  return (
    <Field {...fieldProps}>
      <ListEditor
        values={items}
        disabled={disabled}
        onChange={(next) => {
          onChange(field.path, field.item === 'string' ? next : next.map(Number));
        }}
      />
    </Field>
  );
}

function ChoiceControl({
  field,
  value,
  fieldProps,
  disabled,
  onChange,
}: {
  readonly field: Extract<FieldSpec, { kind: 'choice' }>;
  readonly value: unknown;
  readonly fieldProps: FieldProps;
  readonly disabled: boolean;
  readonly onChange: (path: readonly string[], value: unknown) => void;
}) {
  const choices = useChoices(field.rpc);
  const current = typeof value === 'string' ? value : '';
  const list = offeredChoices(choices.data ?? [], current);
  const known = list.some((choice) => choice.value === current);
  const options = [
    ...(current === '' || !field.required ? [{ value: '', label: '-' }] : []),
    // A stored value the RPC no longer lists stays visible instead of silently changing.
    ...(current !== '' && !known && choices.data !== undefined
      ? [{ value: current, label: `Unknown: ${current}` }]
      : []),
    ...list,
  ];
  return (
    <Field
      {...fieldProps}
      {...(choices.isError
        ? { error: `Could not load the choices: ${choices.error.message}` }
        : {})}
    >
      <Select
        options={options}
        value={current}
        disabled={disabled || choices.isPending}
        onChange={(event) => {
          const next = event.target.value;
          onChange(field.path, next === '' ? undefined : next);
        }}
      />
    </Field>
  );
}
