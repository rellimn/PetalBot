import { useId, useState } from 'react';
import {
  defaultExpr,
  rootsOf,
  type Flow,
  type FlowContext,
  type FlowField,
  type FlowType,
  type Setting,
  formatStamp,
  parseTimeInput,
} from '@petalbot/flows';
import {
  icons,
  IconButton,
  Input,
  NumberInput,
  Select,
  TemplateField,
  Toggletip,
  typeLabel,
  ValuePicker,
  type Fits,
  type ValueGroup,
} from '@petalbot/ui-sdk';
import { offeredChoices, useChoices } from '@petalbot/ui-sdk/host';
import {
  displayExpr,
  editableTemplate,
  sampleOf,
  samplesFor,
  shortcutFor,
  valueTree,
} from './values.ts';
import { useTimeZone } from '../app/instance-settings.ts';
import { numberCheck, useNumberField } from './numbers.ts';
import styles from './flows.module.css';

/** Previews render with this made-up connection; nothing is sent. */
export const PREVIEW_CONNECTION = 'twitch:example';

export interface SettingFieldProps {
  readonly name: string;
  readonly field: FlowField;
  readonly setting: Setting | undefined;
  readonly onChange: (setting: Setting | undefined) => void;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly blockId: string | undefined;
  /** Which values the picker offers; the field's type by default. */
  readonly fits?: Fits;
  /** The values offered instead of the block's (an "Only when" offers its trigger's). */
  readonly tree?: readonly ValueGroup[];
}

/** Free text: a template. Choices, numbers and such: a fixed value. The rest: values only. */
function editorOf(type: FlowType): 'template' | 'fixed' | 'value' {
  if (type.kind === 'text') {
    return type.choice === undefined && type.values === undefined ? 'template' : 'fixed';
  }
  if (['number', 'yesno', 'connection', 'target', 'time'].includes(type.kind)) return 'fixed';
  return 'value';
}

function fixedDefault(type: FlowType, name: string): unknown {
  if (type.kind === 'text' && type.choice !== undefined) return '';
  if (type.kind === 'connection') return '';
  if (type.kind === 'target') return { connection: '' };
  return sampleOf(type, name, '');
}

export function SettingField(props: SettingFieldProps) {
  const { name, field, setting, onChange, flow, context } = props;
  const editor = editorOf(field.type);
  // "Use a value" before one is picked: nothing is stored yet, the picker shows.
  const [picking, setPicking] = useState(false);
  const asValue =
    setting?.kind === 'value' || (setting === undefined && (editor === 'value' || picking));
  const toggle =
    editor === 'value' ? null : (
      <IconButton
        size="sm"
        variant="ghost"
        icon={icons.Braces}
        label={asValue ? 'Type it in' : 'Use a value'}
        aria-pressed={asValue}
        onClick={() => {
          if (asValue) {
            setPicking(false);
            onChange(
              editor === 'template'
                ? { kind: 'text', template: '' }
                : { kind: 'fixed', value: fixedDefault(field.type, name) },
            );
            return;
          }
          const bound = defaultExpr(field.type, rootsOf(flow, context));
          setPicking(true);
          onChange(
            bound === undefined ? undefined : { kind: 'value', expr: bound, ifMissing: 'stop' },
          );
        }}
      />
    );
  return (
    <div className={styles.settingField} role="group" aria-label={name}>
      <div className={styles.settingHead}>
        <span className={styles.settingName}>{name}</span>
        <span className={styles.muted}>{typeLabel(field.type, field.optional)}</span>
        {field.description === undefined ? null : (
          <Toggletip label={`About ${name}`}>{field.description}</Toggletip>
        )}
        {toggle}
      </div>
      {asValue ? (
        <ValueEditor {...props} autoOpen={picking && setting === undefined} />
      ) : editor === 'template' ? (
        <TemplateEditor {...props} />
      ) : (
        <FixedEditor {...props} />
      )}
    </div>
  );
}

function ValueEditor({
  name,
  field,
  setting,
  onChange,
  flow,
  context,
  blockId,
  fits,
  tree,
  autoOpen = false,
}: SettingFieldProps & { readonly autoOpen?: boolean }) {
  const display = (expr: string) => displayExpr(expr, flow, context);
  const groups = tree ?? valueTree(flow, context, blockId);
  const current = setting?.kind === 'value' ? setting : undefined;
  return (
    <div className={styles.valueEditor}>
      <ValuePicker
        groups={groups}
        defaultOpen={autoOpen}
        type={fits ?? field.type}
        display={display}
        onPick={(expr) => {
          onChange({
            kind: 'value',
            expr: shortcutFor(expr, flow, context),
            ifMissing: current?.ifMissing ?? 'stop',
          });
        }}
        trigger={
          <button
            type="button"
            className={styles.valueButton}
            aria-label={`${name}: choose a value`}
          >
            {current ? (
              <span className={styles.token}>{display(current.expr)}</span>
            ) : (
              <span className={styles.muted}>Choose a value</span>
            )}
          </button>
        }
      />
      {current ? (
        <label className={styles.ifMissing}>
          <span className={styles.muted}>If missing</span>
          <Select
            aria-label={`${name}: if missing`}
            options={[
              { value: 'stop', label: 'Stop the flow' },
              { value: 'empty', label: 'Leave empty' },
            ]}
            value={current.ifMissing}
            onChange={(event) => {
              onChange({
                ...current,
                ifMissing: event.target.value === 'empty' ? 'empty' : 'stop',
              });
            }}
          />
        </label>
      ) : null}
    </div>
  );
}

function TemplateEditor({
  name,
  setting,
  onChange,
  flow,
  context,
  blockId,
  tree,
}: SettingFieldProps) {
  const stored = setting?.kind === 'text' ? setting.template : '';
  // Typed text stays as typed (the checker reformats it); a change from elsewhere replaces it.
  const [text, setText] = useState(() => editableTemplate(stored, flow, context));
  const [seen, setSeen] = useState(stored);
  if (seen !== stored) {
    setSeen(stored);
    const outside = editableTemplate(stored, flow, context);
    if (outside !== editableTemplate(text, flow, context)) setText(outside);
  }
  return (
    <TemplateField
      label={name}
      value={text}
      onChange={(next) => {
        setText(next);
        onChange({ kind: 'text', template: next });
      }}
      groups={tree ?? valueTree(flow, context, blockId)}
      display={(expr) => displayExpr(expr, flow, context)}
      insertAs={(expr) => displayExpr(shortcutFor(expr, flow, context), flow, context)}
      samples={samplesFor(flow, context, PREVIEW_CONNECTION)}
      types={Object.fromEntries(rootsOf(flow, context).types)}
    />
  );
}

/** A fixed time, typed as wall time in the instance's zone. */
function TimeInput({
  name,
  value,
  onSet,
}: {
  readonly name: string;
  readonly value: number | undefined;
  readonly onSet: (value: number) => void;
}) {
  const timeZone = useTimeZone();
  return (
    <Input
      aria-label={name}
      type="datetime-local"
      value={value === undefined ? '' : formatStamp(value, timeZone).replace(' ', 'T')}
      onChange={(event) => {
        const parsed = parseTimeInput(event.target.value, Date.now(), timeZone);
        if (parsed !== undefined) onSet(parsed);
      }}
    />
  );
}

/** A fixed number: typed text that isn't a valid number stays in the box, not the flow. */
function FixedNumber({
  name,
  type,
  value,
  onChange,
}: {
  readonly name: string;
  readonly type: Extract<FlowType, { kind: 'number' }>;
  readonly value: number | undefined;
  readonly onChange: (value: number | undefined) => void;
}) {
  const errorId = useId();
  const field = useNumberField(value, onChange, numberCheck(type));
  return (
    <>
      <NumberInput
        aria-label={name}
        value={field.value}
        onChange={field.onChange}
        onBlur={field.commit}
        onKeyDown={field.onKeyDown}
        {...(field.error === undefined
          ? {}
          : { 'aria-invalid': true, 'aria-describedby': errorId })}
      />
      {field.error === undefined ? null : (
        <p id={errorId} className={styles.fieldError}>
          {field.error}
        </p>
      )}
    </>
  );
}

function FixedEditor({ name, field, setting, onChange }: SettingFieldProps) {
  const type = field.type;
  const value: unknown = setting?.kind === 'fixed' ? setting.value : undefined;
  const set = (next: unknown) => {
    onChange({ kind: 'fixed', value: next });
  };
  if (type.kind === 'time') {
    return (
      <TimeInput name={name} value={typeof value === 'number' ? value : undefined} onSet={set} />
    );
  }
  if (type.kind === 'number') {
    return (
      <FixedNumber
        name={name}
        type={type}
        value={typeof value === 'number' ? value : undefined}
        onChange={(next) => {
          if (next === undefined) onChange(undefined);
          else set(next);
        }}
      />
    );
  }
  if (type.kind === 'yesno') {
    return (
      <Select
        aria-label={name}
        options={[
          ...(typeof value === 'boolean' ? [] : [{ value: '', label: 'Choose...' }]),
          { value: 'yes', label: 'yes' },
          { value: 'no', label: 'no' },
        ]}
        value={typeof value === 'boolean' ? (value ? 'yes' : 'no') : ''}
        onChange={(event) => {
          if (event.target.value === '') onChange(undefined);
          else set(event.target.value === 'yes');
        }}
      />
    );
  }
  if (type.kind === 'text' && type.choice !== undefined) {
    return <ChoiceEditor name={name} rpc={type.choice} value={value} onPick={set} />;
  }
  if (type.kind === 'text' && type.values !== undefined) {
    return (
      <Select
        aria-label={name}
        options={[
          ...(typeof value === 'string' && type.values.includes(value)
            ? []
            : [{ value: '', label: 'Choose...' }]),
          ...type.values.map((option) => ({ value: option, label: option })),
        ]}
        value={typeof value === 'string' && type.values.includes(value) ? value : ''}
        onChange={(event) => {
          if (event.target.value === '') onChange(undefined);
          else set(event.target.value);
        }}
      />
    );
  }
  if (type.kind === 'connection' || type.kind === 'target') {
    const shown =
      typeof value === 'string'
        ? value
        : typeof value === 'object' && value !== null && 'connection' in value
          ? String(value.connection)
          : '';
    return (
      <Input
        aria-label={name}
        placeholder="twitch:channel"
        value={shown}
        onChange={(event) => {
          const connection = event.target.value.trim();
          set(type.kind === 'target' ? { connection } : connection);
        }}
      />
    );
  }
  return <p className={styles.muted}>This value can only come from the flow.</p>;
}

function ChoiceEditor({
  name,
  rpc,
  value,
  onPick,
}: {
  readonly name: string;
  readonly rpc: string;
  readonly value: unknown;
  readonly onPick: (value: string) => void;
}) {
  const choices = useChoices(rpc);
  const current = typeof value === 'string' ? value : '';
  const options = offeredChoices(choices.data ?? [], current);
  const known = options.some((option) => option.value === current);
  return (
    <Select
      aria-label={name}
      options={[
        ...(current === '' ? [{ value: '', label: 'Choose...' }] : []),
        ...(known || current === '' ? [] : [{ value: current, label: current }]),
        ...options,
      ]}
      value={current}
      onChange={(event) => {
        onPick(event.target.value);
      }}
    />
  );
}
