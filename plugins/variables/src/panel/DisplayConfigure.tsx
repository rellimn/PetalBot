/**
 * The Variable display's configure form in Admin > Overlays: the variable, the component, one
 * binding per slot of the component, and whether it starts shown. Unbound slots follow the
 * overlay's variable (a number slot its value, a text slot its name).
 */
import { useState } from 'react';
import {
  Button,
  Checkbox,
  Field,
  Input,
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
type ComponentInfo = NonNullable<
  ReturnType<typeof api.variables.components.useQuery>['data']
>[number];
type Variable = NonNullable<ReturnType<typeof api.core.variables.useQuery>['data']>[number];
type Kind = 'overlay' | Binding['kind'];

export function DisplayConfigure({ config, save }: Props) {
  const variables = api.core.variables.useQuery();
  const components = api.variables.components.useQuery();
  if (variables.data === undefined || components.data === undefined) {
    return <Spinner label="Loading" />;
  }
  return (
    <Form config={config} save={save} variables={variables.data} components={components.data} />
  );
}

function BindingRow({
  slot,
  binding,
  variableOptions,
  onChange,
}: {
  readonly slot: Slot;
  readonly binding: Binding | undefined;
  readonly variableOptions: readonly { value: string; label: string }[];
  readonly onChange: (binding: Binding | undefined) => void;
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
      <Field label={slot.name} help={slot.type === 'number' ? 'Number slot' : 'Text slot'}>
        <Select
          options={kinds}
          value={binding?.kind ?? 'overlay'}
          onChange={(event) => {
            pick(event.target.value as Kind);
          }}
        />
      </Field>
      {binding === undefined ? null : binding.kind === 'fixed' ? (
        <Field label={`${slot.name}: text`}>
          <Input
            value={binding.value}
            maxLength={200}
            onChange={(event) => {
              onChange({ kind: 'fixed', value: event.target.value });
            }}
          />
        </Field>
      ) : (
        <Field label={`${slot.name}: variable`}>
          <Select
            options={variableOptions}
            value={binding.variable}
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
  config,
  save,
  variables,
  components,
}: Pick<Props, 'config' | 'save'> & {
  readonly variables: readonly Variable[];
  readonly components: readonly ComponentInfo[];
}) {
  const globals = variables.filter((variable) => variable.scope === 'global');
  const [variable, setVariable] = useState(config?.variable ?? globals[0]?.id ?? '');
  const [ref, setRef] = useState(config?.component ?? 'builtin:counter');
  const [startsShown, setStartsShown] = useState(config?.startsShown ?? false);
  const [bindings, setBindings] = useState<Readonly<Record<string, Binding>>>(() => {
    const parsed: Record<string, Binding> = {};
    for (const id of Object.keys(config?.bindings ?? {})) {
      const binding = config === undefined ? undefined : bindingOf(config, id);
      if (binding !== undefined) parsed[id] = binding;
    }
    return parsed;
  });
  const [variableError, setVariableError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const component = components.find((item) => item.ref === ref);
  const variableOptions = globals.map((item) => ({ value: item.id, label: item.name }));
  const overlayVariableOptions = [...variableOptions];
  if (variable !== '' && !globals.some((item) => item.id === variable)) {
    overlayVariableOptions.push({ value: variable, label: 'Unknown variable' });
  }
  const componentOptions = components.map((item) => ({ value: item.ref, label: item.name }));
  if (component === undefined) componentOptions.push({ value: ref, label: 'Unknown component' });

  const submit = async () => {
    if (variable === '') {
      setVariableError('Pick a variable.');
      return;
    }
    setSaving(true);
    try {
      // Only the chosen component's slots: switching components drops the old bindings.
      const kept = Object.fromEntries(
        (component?.slots ?? []).flatMap((slot) => {
          const binding = bindings[slot.id];
          return binding === undefined ? [] : [[slot.id, binding]];
        }),
      );
      await save({ variable, component: ref, bindings: kept, startsShown });
    } catch {
      // The overlay manager shows the toast.
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className={styles.form} disabled={saving}>
      <legend>Configuration</legend>
      <Field label="Variable" {...(variableError === undefined ? {} : { error: variableError })}>
        <Select
          options={overlayVariableOptions}
          value={variable}
          onChange={(event) => {
            setVariable(event.target.value);
            setVariableError(undefined);
          }}
        />
      </Field>
      <Field label="Component">
        <Select
          options={componentOptions}
          value={ref}
          onChange={(event) => {
            setRef(event.target.value);
          }}
        />
      </Field>
      {component === undefined ? (
        <p className={styles.usage}>This component no longer exists. Pick another one.</p>
      ) : component.slots.length === 0 ? null : (
        <fieldset className={styles.look}>
          <legend>Slots</legend>
          {component.slots.map((slot) => (
            <BindingRow
              key={slot.id}
              slot={slot}
              binding={bindings[slot.id]}
              variableOptions={variableOptions}
              onChange={(binding) => {
                const next = { ...bindings };
                if (binding === undefined) {
                  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- slot ids are keys
                  delete next[slot.id];
                } else {
                  next[slot.id] = binding;
                }
                setBindings(next);
              }}
            />
          ))}
        </fieldset>
      )}
      <Checkbox label="Starts shown" checked={startsShown} onCheckedChange={setStartsShown} />
      <div className={styles.actions}>
        <Button
          variant="primary"
          loading={saving}
          onClick={() => {
            void submit();
          }}
        >
          Save
        </Button>
      </div>
    </fieldset>
  );
}
