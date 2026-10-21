/**
 * The Variable display's configure form in Admin > Overlays: the template (edited with variable
 * names, stored with ids), whether it starts shown, and its looks as tabs.
 */
import { useState } from 'react';
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Spinner,
  Textarea,
  type OverlayConfigureProps,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import { Look, type variablesContract } from '../contract.ts';
import { toIds, toNames, type KnownVariable } from '../template.ts';
import styles from '../panel.module.css';

type Props = OverlayConfigureProps<typeof variablesContract, 'display'>;

const DEFAULTS = Look.parse({ name: 'Normal' });

export function DisplayConfigure({ config, save }: Props) {
  const variables = api.core.variables.useQuery();
  if (variables.data === undefined) return <Spinner label="Loading variables" />;
  return <Form config={config} save={save} variables={variables.data} />;
}

function Form({
  config,
  save,
  variables,
}: Omit<Props, 'instanceId'> & { readonly variables: readonly KnownVariable[] }) {
  const [template, setTemplate] = useState(toNames(config?.template ?? '', variables));
  const [startsShown, setStartsShown] = useState(config?.startsShown ?? false);
  const [looks, setLooks] = useState<readonly Look[]>(config?.looks ?? [DEFAULTS]);
  const [defaultLook, setDefaultLook] = useState(config?.defaultLook ?? 'Normal');
  const [selected, setSelected] = useState(0);
  const [templateError, setTemplateError] = useState<string | undefined>(undefined);
  const [lookError, setLookError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const look = looks[selected] ?? looks[0] ?? DEFAULTS;

  const change = (patch: Partial<Look>) => {
    setLooks(looks.map((item, index) => (index === selected ? { ...item, ...patch } : item)));
    setLookError(undefined);
  };

  const submit = async () => {
    const ids = toIds(template, variables);
    setTemplateError(ids.ok ? undefined : ids.error);
    const names = looks.map((item) => item.name.trim());
    const duplicate = new Set(names).size !== names.length;
    setLookError(duplicate ? 'Each look needs its own name' : undefined);
    if (!ids.ok || duplicate) return;
    setSaving(true);
    try {
      await save({
        template: ids.text,
        startsShown,
        looks: [...looks],
        defaultLook: names.includes(defaultLook) ? defaultLook : (names[0] ?? 'Normal'),
      });
    } catch {
      // The overlay manager shows the toast.
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className={styles.form} disabled={saving}>
      <legend>Configuration</legend>
      <Field
        label="Shows"
        help="Variables as {vars.name}; formats like {vars.hydrate | number} work too."
        {...(templateError === undefined ? {} : { error: templateError })}
      >
        <Input
          value={template}
          maxLength={500}
          onChange={(event) => {
            setTemplate(event.target.value);
            setTemplateError(undefined);
          }}
        />
      </Field>
      <Checkbox label="Starts shown" checked={startsShown} onCheckedChange={setStartsShown} />
      <div className={styles.tabs}>
        {looks.map((item, index) => (
          <Button
            key={index}
            size="sm"
            variant={index === selected ? 'primary' : 'ghost'}
            aria-pressed={index === selected}
            onClick={() => {
              setSelected(index);
            }}
          >
            {item.name === '' ? `Look ${String(index + 1)}` : item.name}
          </Button>
        ))}
        {looks.length < 10 ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setLooks([...looks, { ...DEFAULTS, name: `Look ${String(looks.length + 1)}` }]);
              setSelected(looks.length);
            }}
          >
            + Add look
          </Button>
        ) : null}
      </div>
      <div className={styles.look}>
        <Field label="Look name" {...(lookError === undefined ? {} : { error: lookError })}>
          <Input
            value={look.name}
            maxLength={30}
            onChange={(event) => {
              change({ name: event.target.value });
            }}
          />
        </Field>
        <div className={styles.pair}>
          <Field label="Font" help="A font installed where OBS runs; empty: the default.">
            <Input
              value={look.font}
              onChange={(event) => {
                change({ font: event.target.value });
              }}
            />
          </Field>
          <NumberField
            key={`size-${String(selected)}-${String(looks.length)}`}
            label="Size (px)"
            value={look.size}
            min={8}
            max={400}
            onChange={(size) => {
              change({ size });
            }}
          />
          <Field label="Color">
            <Input
              value={look.color}
              onChange={(event) => {
                change({ color: event.target.value });
              }}
            />
          </Field>
          <Field label="Backdrop" help="A CSS color; empty: none.">
            <Input
              value={look.backdrop}
              onChange={(event) => {
                change({ backdrop: event.target.value });
              }}
            />
          </Field>
          <NumberField
            key={`radius-${String(selected)}-${String(looks.length)}`}
            label="Corner radius (px)"
            value={look.radius}
            min={0}
            max={200}
            onChange={(radius) => {
              change({ radius });
            }}
          />
          <Field label="Backdrop image URL">
            <Input
              value={look.image}
              onChange={(event) => {
                change({ image: event.target.value });
              }}
            />
          </Field>
        </div>
        <Field
          label="CSS"
          help="Style it with data-state, data-look, data-changed, --value and --var-<name>."
        >
          <Textarea
            className={styles.css}
            value={look.css}
            onChange={(event) => {
              change({ css: event.target.value });
            }}
          />
        </Field>
        <div className={styles.actions}>
          <Button
            size="sm"
            variant="danger"
            disabled={looks.length === 1}
            onClick={() => {
              setLooks(looks.filter((_, index) => index !== selected));
              setSelected(0);
            }}
          >
            Remove look
          </Button>
        </div>
      </div>
      <Field label="Default look">
        <Select
          options={looks.map((item) => ({ value: item.name, label: item.name }))}
          value={defaultLook}
          onChange={(event) => {
            setDefaultLook(event.target.value);
          }}
        />
      </Field>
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

/** A whole number field that may be empty while typing; only valid numbers reach `onChange`. */
function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <Field label={label}>
      <Input
        type="number"
        min={min}
        max={max}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          const parsed = Number(event.target.value);
          if (event.target.value.trim() !== '' && Number.isInteger(parsed)) {
            onChange(Math.min(max, Math.max(min, parsed)));
          }
        }}
        onBlur={() => {
          setText(String(value));
        }}
      />
    </Field>
  );
}
