/**
 * The Variable display's configure form in Admin > Overlays. Simple: the variable, its label,
 * size, whether it starts shown and the style. Advanced: a template that replaces label and
 * value, and the style's looks (a preset read-only, a saved style shared with other overlays, or
 * this overlay's own looks).
 */
import { useState, type ReactNode } from 'react';
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Spinner,
  type OverlayConfigureProps,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import { Look, type DisplayConfig, type Style, type variablesContract } from '../contract.ts';
import { PRESETS, presetOf, savedIdOf } from '../presets.ts';
import { toIds, toNames, type KnownVariable } from '../template.ts';
import styles from '../panel.module.css';
import { LookEditor } from './LookEditor.tsx';
import { StyleNameDialog } from './StyleNameDialog.tsx';

type Props = OverlayConfigureProps<typeof variablesContract, 'display'>;
type SavedStyleInfo = NonNullable<ReturnType<typeof api.variables.styles.useQuery>['data']>[number];

const OWN_LOOKS: Style = { looks: [Look.parse({ name: 'Normal' })], defaultLook: 'Normal' };
const SIZES = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

export function DisplayConfigure({ config, save, instanceId }: Props) {
  const variables = api.core.variables.useQuery();
  const saved = api.variables.styles.useQuery();
  if (variables.data === undefined || saved.data === undefined) {
    return <Spinner label="Loading" />;
  }
  return (
    <Form
      config={config}
      save={save}
      instanceId={instanceId}
      variables={variables.data}
      saved={saved.data}
    />
  );
}

/** What's wrong with the looks' names, if anything; the server checks again. */
function lookNameError(style: Style): string | undefined {
  const names = style.looks.map((look) => look.name.trim());
  if (names.includes('')) return 'Give each look a name';
  return new Set(names).size === names.length ? undefined : 'Each look needs its own name';
}

/** Trimmed names and a default look the style has. */
function tidy(style: Style): Style {
  const looks = style.looks.map((look) => ({ ...look, name: look.name.trim() }));
  const names = looks.map((look) => look.name);
  return {
    looks,
    defaultLook: names.includes(style.defaultLook) ? style.defaultLook : (names[0] ?? 'Normal'),
  };
}

function Form({
  config,
  save,
  instanceId,
  variables,
  saved,
}: Props & {
  readonly variables: readonly KnownVariable[];
  readonly saved: readonly SavedStyleInfo[];
}) {
  const globals = variables.filter((variable) => variable.scope === 'global');
  const [variable, setVariable] = useState(config?.variable ?? globals[0]?.id ?? '');
  const [label, setLabel] = useState(config?.label ?? '');
  const [size, setSize] = useState<DisplayConfig['size']>(config?.size ?? 'medium');
  const [startsShown, setStartsShown] = useState(config?.startsShown ?? false);
  const [style, setStyle] = useState(config?.style ?? 'preset:counter');
  const [template, setTemplate] = useState(toNames(config?.template ?? '', variables));
  const [own, setOwn] = useState<Style>(
    config === undefined ? OWN_LOOKS : { looks: config.looks, defaultLook: config.defaultLook },
  );
  /** The saved style being edited here, by id; filled when it's picked. */
  const [edited, setEdited] = useState<Readonly<Record<string, Style>>>({});
  const [variableError, setVariableError] = useState<string | undefined>(undefined);
  const [templateError, setTemplateError] = useState<string | undefined>(undefined);
  const [lookError, setLookError] = useState<string | undefined>(undefined);
  const [naming, setNaming] = useState(false);
  const [saving, setSaving] = useState(false);
  const updateStyle = api.variables.updateStyle.useMutation({ error: 'Could not save the style' });

  const savedId = savedIdOf(style);
  const savedStyle = saved.find((item) => item.id === savedId);
  const preset = presetOf(style);
  const sharedLooks: Style | undefined =
    savedId === undefined
      ? undefined
      : (edited[savedId] ??
        (savedStyle === undefined
          ? undefined
          : { looks: savedStyle.looks, defaultLook: savedStyle.defaultLook }));
  const variableName = variables.find((item) => item.id === variable)?.name ?? '';

  const variableOptions = globals.map((item) => ({ value: item.id, label: item.name }));
  if (variable !== '' && !globals.some((item) => item.id === variable)) {
    variableOptions.push({ value: variable, label: 'Unknown variable' });
  }
  const styleOptions = [
    ...PRESETS.map((item) => ({ value: `preset:${item.id}`, label: item.name })),
    ...saved.map((item) => ({ value: `style:${item.id}`, label: item.name })),
    { value: 'custom', label: 'Custom (this overlay only)' },
  ];

  /** Shows the form's errors; the stored template when there are none. */
  const check = (editable: Style | undefined): string | undefined => {
    const ids =
      template.trim() === '' ? { ok: true as const, text: '' } : toIds(template, variables);
    setTemplateError(ids.ok ? undefined : ids.error);
    setVariableError(variable === '' ? 'Pick a variable.' : undefined);
    const names = editable === undefined ? undefined : lookNameError(editable);
    setLookError(names);
    return ids.ok && variable !== '' && names === undefined ? ids.text : undefined;
  };

  const submit = async (ref: string = style) => {
    const editable =
      ref === 'custom' ? own : savedIdOf(ref) === undefined ? undefined : sharedLooks;
    const storedTemplate = check(editable);
    if (storedTemplate === undefined) return;
    setSaving(true);
    try {
      const id = savedIdOf(ref);
      if (id !== undefined && id === savedId && sharedLooks !== undefined) {
        const result = await updateStyle.mutateAsync({ id, ...tidy(sharedLooks) });
        // The mutation's toast says why.
        if (!result.ok) return;
      }
      const looks = tidy(own);
      await save({
        variable,
        label: label.trim(),
        size,
        startsShown,
        style: ref,
        template: storedTemplate,
        looks: [...looks.looks],
        defaultLook: looks.defaultLook,
      });
    } catch {
      // The overlay manager shows the toast.
    } finally {
      setSaving(false);
    }
  };

  /** Rejects when the call fails; the dialog says so. */
  const saveAsShared = async (name: string): Promise<string | undefined> => {
    // The overlay is saved right after, so the whole form must be fine first.
    if (check(own) === undefined) return 'Fix the errors in the form first.';
    const result = await api.variables.createStyle.call({ name, ...tidy(own) });
    if (!result.ok) {
      return result.error.code === 'style-name-taken'
        ? 'A style with this name exists.'
        : (result.message ?? 'Could not save the style.');
    }
    setNaming(false);
    setStyle(`style:${result.id}`);
    setEdited({ ...edited, [result.id]: tidy(own) });
    await submit(`style:${result.id}`);
    return undefined;
  };

  let looks: ReactNode;
  if (preset !== undefined) {
    looks = (
      <>
        <LookEditor key={style} style={preset.style} readOnly onChange={() => undefined} />
        <div className={styles.actions}>
          <Button
            size="sm"
            onClick={() => {
              setOwn(structuredClone(preset.style));
              setStyle('custom');
            }}
          >
            Make a copy to edit
          </Button>
        </div>
      </>
    );
  } else if (savedId !== undefined && sharedLooks !== undefined) {
    const others = (savedStyle?.usedBy ?? []).filter((overlay) => overlay.id !== instanceId);
    looks = (
      <>
        <p className={styles.usage}>
          {others.length === 0
            ? 'Used by: only this overlay'
            : `Also used by: ${others.map((overlay) => overlay.name).join(', ')}`}
        </p>
        <LookEditor
          key={style}
          style={sharedLooks}
          readOnly={false}
          error={lookError}
          onChange={(next) => {
            setEdited({ ...edited, [savedId]: next });
            setLookError(undefined);
          }}
        />
      </>
    );
  } else if (savedId !== undefined) {
    looks = <p className={styles.usage}>This style no longer exists. Pick another one.</p>;
  } else {
    looks = (
      <>
        <LookEditor
          key={style}
          style={own}
          readOnly={false}
          error={lookError}
          onChange={(next) => {
            setOwn(next);
            setLookError(undefined);
          }}
        />
        <div className={styles.actions}>
          <Button
            size="sm"
            onClick={() => {
              setNaming(true);
            }}
          >
            Save as shared style
          </Button>
        </div>
      </>
    );
  }

  return (
    <fieldset className={styles.form} disabled={saving}>
      <legend>Configuration</legend>
      <Field label="Variable" {...(variableError === undefined ? {} : { error: variableError })}>
        <Select
          options={variableOptions}
          value={variable}
          onChange={(event) => {
            setVariable(event.target.value);
            setVariableError(undefined);
          }}
        />
      </Field>
      <Field label="Label" help="Shown before the value.">
        <Input
          value={label}
          maxLength={40}
          placeholder={variableName}
          onChange={(event) => {
            setLabel(event.target.value);
          }}
        />
      </Field>
      <Field label="Size">
        <Select
          options={SIZES}
          value={size}
          onChange={(event) => {
            setSize(event.target.value as DisplayConfig['size']);
          }}
        />
      </Field>
      <Checkbox label="Starts shown" checked={startsShown} onCheckedChange={setStartsShown} />
      <Field label="Style">
        <Select
          options={styleOptions}
          value={style}
          onChange={(event) => {
            setStyle(event.target.value);
            setLookError(undefined);
          }}
        />
      </Field>
      <details className={styles.advanced}>
        <summary>Advanced</summary>
        <div className={styles.form}>
          <Field
            label="Template"
            help="Empty: the label and the value. Variables as {vars.name}; formats like {vars.hydrate | number} work too."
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
          {looks}
        </div>
      </details>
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
      {naming ? (
        <StyleNameDialog
          title="Save as shared style"
          failureText="Could not save the style"
          onConfirm={saveAsShared}
          onCancel={() => {
            setNaming(false);
          }}
        />
      ) : null}
    </fieldset>
  );
}
