/**
 * The Variable display's configure form in Stream > Overlays: the variable, the component, one
 * binding per slot of the component, and whether it starts shown. Unbound slots follow the
 * overlay's variable (a number slot its value, a text slot its name). The form is controlled:
 * Stream > Overlays holds the draft and owns Save.
 */
import {
  Checkbox,
  Field,
  Input,
  LoadFailed,
  Select,
  Spinner,
  type OverlayConfigureProps,
} from '@petalbot/ui-sdk';
import { bindingOf, type Binding } from '../bindings.ts';
import { api } from '../client.ts';
import type { Slot } from '../component/schema.ts';
import type { variablesContract } from '../contract.ts';
import styles from '../panel.module.css';

type Props = OverlayConfigureProps<typeof variablesContract, 'display'>;
type Value = NonNullable<Props['value']>;
type ComponentInfo = NonNullable<
  ReturnType<typeof api.variables.components.useQuery>['data']
>[number];
type Variable = NonNullable<ReturnType<typeof api.core.variables.useQuery>['data']>[number];
type Kind = 'overlay' | Binding['kind'];

/** What `core.variableValues` answers in one call: more variables don't show on stream. */
const MAX_VARIABLES = 20;

export function DisplayConfigure({ value, onChange, issues, disabled }: Props) {
  const variables = api.core.variables.useQuery();
  const components = api.variables.components.useQuery();
  if (variables.data === undefined || components.data === undefined) {
    if (variables.isError || components.isError) {
      return (
        <LoadFailed
          what="the variables and components"
          onRetry={() => {
            if (variables.isError) void variables.refetch();
            if (components.isError) void components.refetch();
          }}
        />
      );
    }
    return <Spinner label="Loading" />;
  }
  return (
    <Form
      value={value}
      onChange={onChange}
      issues={issues}
      disabled={disabled}
      variables={variables.data}
      components={components.data}
    />
  );
}

function BindingRow({
  slot,
  binding,
  variableOptions,
  onChange,
  disabled,
}: {
  readonly slot: Slot;
  readonly binding: Binding | undefined;
  readonly variableOptions: readonly { value: string; label: string }[];
  readonly onChange: (binding: Binding | undefined) => void;
  readonly disabled: boolean;
}) {
  const kinds = [
    { value: 'overlay', label: "Overlay's variable" },
    { value: 'variable', label: 'Variable' },
    ...(slot.type === 'text' ? [{ value: 'variableName', label: 'Variable name' }] : []),
    { value: 'fixed', label: 'Fixed' },
  ];
  const firstVariable = variableOptions[0]?.value ?? '';
  const pick = (kind: Kind) => {
    if (kind === 'overlay') onChange(undefined);
    else if (kind === 'fixed') onChange({ kind, value: '' });
    else onChange({ kind, variable: firstVariable });
  };
  return (
    <div className={styles.pair}>
      <Field label={slot.name}>
        <Select
          options={kinds}
          value={binding?.kind ?? 'overlay'}
          disabled={disabled}
          onChange={(event) => {
            pick(event.target.value as Kind);
          }}
        />
      </Field>
      {binding === undefined ? null : binding.kind === 'fixed' ? (
        <Field label={`Text for ${slot.name}`}>
          <Input
            value={binding.value}
            maxLength={200}
            disabled={disabled}
            onChange={(event) => {
              onChange({ kind: 'fixed', value: event.target.value });
            }}
          />
        </Field>
      ) : (
        <Field label={`Variable for ${slot.name}`}>
          <Select
            options={variableOptions}
            value={binding.variable}
            disabled={disabled}
            onChange={(event) => {
              onChange({ kind: binding.kind, variable: event.target.value });
            }}
          />
        </Field>
      )}
    </div>
  );
}

function Form({
  value,
  onChange,
  issues,
  disabled,
  variables,
  components,
}: Pick<Props, 'value' | 'onChange' | 'issues' | 'disabled'> & {
  readonly variables: readonly Variable[];
  readonly components: readonly ComponentInfo[];
}) {
  const globals = variables.filter((variable) => variable.scope === 'global');
  const variableOptions = globals.map((item) => ({ value: item.id, label: item.name }));
  const issueAt = (key: string) => issues.find((issue) => issue.path[0] === key)?.message;
  const variableError = issueAt('variable');
  const variableErrorProps = variableError === undefined ? {} : { error: variableError };

  if (value === undefined) {
    // The stored config doesn't fit (a new or an old instance): start with the variable.
    return (
      <div className={styles.form}>
        <Field label="Variable" {...variableErrorProps}>
          <Select
            options={[{ value: '', label: 'Pick a variable' }, ...variableOptions]}
            value=""
            disabled={disabled}
            onChange={(event) => {
              if (event.target.value === '') return;
              onChange({
                variable: event.target.value,
                component: 'builtin:counter',
                bindings: {},
                startsShown: false,
              });
            }}
          />
        </Field>
      </div>
    );
  }

  const ref = value.component ?? 'builtin:counter';
  const component = components.find((item) => item.ref === ref);
  const bindings: Readonly<Record<string, Binding>> = Object.fromEntries(
    Object.keys(value.bindings ?? {}).flatMap((id) => {
      const binding = bindingOf({ variable: value.variable, bindings: value.bindings ?? {} }, id);
      return binding === undefined ? [] : [[id, binding] as const];
    }),
  );
  const change = (patch: Partial<Value>) => {
    onChange({ ...value, ...patch });
  };

  const overlayVariableOptions = [...variableOptions];
  if (value.variable !== '' && !globals.some((item) => item.id === value.variable)) {
    overlayVariableOptions.push({ value: value.variable, label: 'Unknown variable' });
  }
  const componentOptions = components.map((item) => ({ value: item.ref, label: item.name }));
  if (component === undefined) componentOptions.push({ value: ref, label: 'Unknown component' });

  // The overlay's variable and every bound one count against the stream's limit.
  const used = new Set([value.variable]);
  for (const slot of component?.slots ?? []) {
    const binding = bindings[slot.id];
    if (binding !== undefined && binding.kind !== 'fixed') used.add(binding.variable);
  }
  const bindingsError = issueAt('bindings');
  const componentError = issueAt('component');

  return (
    <div className={styles.form}>
      <Field label="Variable" {...variableErrorProps}>
        <Select
          options={overlayVariableOptions}
          value={value.variable}
          disabled={disabled}
          onChange={(event) => {
            change({ variable: event.target.value });
          }}
        />
      </Field>
      <Field label="Component" {...(componentError === undefined ? {} : { error: componentError })}>
        <Select
          options={componentOptions}
          value={ref}
          disabled={disabled}
          onChange={(event) => {
            const next = components.find((item) => item.ref === event.target.value);
            // Only the chosen component's slots keep their bindings.
            const kept = Object.fromEntries(
              (next?.slots ?? []).flatMap((slot) => {
                const binding = bindings[slot.id];
                return binding === undefined ? [] : [[slot.id, binding] as const];
              }),
            );
            change({ component: event.target.value, bindings: kept });
          }}
        />
      </Field>
      {component === undefined ? (
        <p className={styles.usage}>This component no longer exists. Pick another one.</p>
      ) : component.slots.length === 0 ? null : (
        <fieldset className={styles.slots}>
          <legend>Slots</legend>
          {component.slots.map((slot) => (
            <BindingRow
              key={slot.id}
              slot={slot}
              binding={bindings[slot.id]}
              variableOptions={variableOptions}
              disabled={disabled}
              onChange={(binding) => {
                const next: Record<string, Binding> = { ...bindings };
                if (binding === undefined) {
                  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- slot ids are keys
                  delete next[slot.id];
                } else {
                  next[slot.id] = binding;
                }
                change({ bindings: next });
              }}
            />
          ))}
          {used.size > MAX_VARIABLES ? (
            <p className={styles.usage} role="status">
              Only the first {MAX_VARIABLES} different variables show on stream.
            </p>
          ) : null}
          {bindingsError === undefined ? null : (
            <p className={styles.error} role="alert">
              {bindingsError}
            </p>
          )}
        </fieldset>
      )}
      <Checkbox
        label="Starts shown"
        checked={value.startsShown ?? false}
        disabled={disabled}
        onCheckedChange={(startsShown) => {
          change({ startsShown });
        }}
      />
    </div>
  );
}
