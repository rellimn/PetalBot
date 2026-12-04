import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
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
  baseExpr,
  findNode,
  Input,
  NumberInput,
  PillField,
  pillLabel,
  makeRoomBelow,
  pillNotes,
  useChoiceLabel,
  SegmentedControl,
  Select,
  Toggletip,
  typeLabel,
  ValuePicker,
  ValuePopover,
  type Fits,
  type ValueGroup,
} from '@petalbot/ui-sdk';
import { offeredChoices, useChoices } from '@petalbot/ui-sdk/host';
import {
  displayExpr,
  sampleOf,
  samplesFor,
  shortcutFor,
  textOfSetting,
  textSetting,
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
  /** "Custom" + "Reset to default" in the head (an open line that folds at its default). */
  readonly reset?: ReactNode;
  /** A problem about this setting, shown under it. */
  readonly error?: string;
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
  // Value chosen before one is picked: nothing is stored yet, the picker shows.
  const [picking, setPicking] = useState(false);
  const asValue =
    editor === 'value' ||
    setting?.kind === 'value' ||
    (setting === undefined && editor === 'fixed' && picking);
  const toggle =
    editor !== 'fixed' ? null : (
      <SegmentedControl
        label={`${name}: fixed or value`}
        options={[
          { value: 'fixed', label: 'Fixed' },
          { value: 'value', label: 'Value' },
        ]}
        value={asValue ? 'value' : 'fixed'}
        onChange={(mode) => {
          if (mode === 'fixed') {
            setPicking(false);
            onChange({ kind: 'fixed', value: fixedDefault(field.type, name) });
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
      <div className={styles.settingHead} data-field-head>
        <span className={styles.settingName}>{name}</span>
        <span className={styles.muted}>{typeLabel(field.type, field.optional)}</span>
        {field.description === undefined ? null : (
          <Toggletip label={`About ${name}`}>{field.description}</Toggletip>
        )}
        {props.reset}
        {toggle}
      </div>
      {editor === 'template' ? (
        <TemplateEditor {...props} />
      ) : asValue ? (
        <ValueEditor {...props} autoOpen={picking && setting === undefined} />
      ) : (
        <FixedEditor {...props} />
      )}
      {props.error === undefined ? null : <p className={styles.fieldError}>{props.error}</p>}
    </div>
  );
}

/** A value of the flow in a non-text field: a chip that opens the picker or the value popover. */
export function ValueEditor({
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
  const chip = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<'picker' | 'popover' | undefined>(
    autoOpen ? 'picker' : undefined,
  );
  const [focusInputs, setFocusInputs] = useState(false);
  const { choiceLabel } = useChoiceLabel(groups);
  const label =
    current === undefined ? undefined : pillLabel(current.expr, groups, display, choiceLabel);
  const notes = label === undefined ? undefined : pillNotes(label);
  const backToChip = (event: Event) => {
    event.preventDefault();
    chip.current?.focus();
  };
  return (
    <div className={styles.valueEditor}>
      <button
        ref={chip}
        type="button"
        className={styles.valueButton}
        aria-label={
          label === undefined
            ? `${name}: choose a value`
            : `${name}: ${[label.crumbs.join(' > '), notes].filter(Boolean).join(' ')}`
        }
        onClick={() => {
          setFocusInputs(false);
          makeRoomBelow(chip.current);
          setOpen(current === undefined ? 'picker' : 'popover');
        }}
      >
        {label === undefined ? (
          <span className={styles.muted}>Choose a value</span>
        ) : (
          <span
            className={styles.chipPill}
            data-danger={label.valid && label.known ? undefined : ''}
          >
            {label.crumbs.map((crumb, at) => (
              <span key={at}>
                {at > 0 ? <span className={styles.chipSep}> &gt; </span> : null}
                {crumb}
              </span>
            ))}
            {notes === undefined ? null : <span className={styles.chipSep}> {notes}</span>}
          </span>
        )}
      </button>
      <ValuePicker
        groups={groups}
        type={fits ?? field.type}
        display={display}
        askInputs={false}
        side="bottom"
        anchor={chip}
        open={open === 'picker'}
        onOpenChange={(next) => {
          setOpen(next ? 'picker' : undefined);
        }}
        onCloseAutoFocus={(event) => {
          if (open === 'popover') event.preventDefault();
          else backToChip(event);
        }}
        onPick={(expr) => {
          onChange({
            kind: 'value',
            expr: shortcutFor(expr, flow, context),
            ifMissing: current?.ifMissing ?? 'stop',
          });
          // A value with inputs: set them in its popover right away.
          const node = findNode(groups, baseExpr(expr) ?? expr);
          if ((node?.inputs ?? []).length > 0) {
            setFocusInputs(true);
            setOpen('popover');
          }
        }}
      />
      {current === undefined ? null : (
        <ValuePopover
          source={current.expr}
          onChange={(expr) => {
            onChange({ ...current, expr });
          }}
          {...(field.optional || defaultExpr(field.type, rootsOf(flow, context)) === undefined
            ? {
                onRemove: () => {
                  setOpen(undefined);
                  onChange(undefined);
                },
              }
            : {})}
          groups={groups}
          display={display}
          samples={samplesFor(flow, context, PREVIEW_CONNECTION)}
          type={fits ?? field.type}
          missing={{
            kind: 'setting',
            ifMissing: current.ifMissing,
            optional: field.optional,
            onChange: (ifMissing) => {
              onChange({ ...current, ifMissing });
            },
          }}
          open={open === 'popover'}
          onOpenChange={(next) => {
            setOpen(next ? 'popover' : undefined);
          }}
          anchor={chip}
          side="bottom"
          {...(focusInputs ? { initialFocus: 'inputs' as const } : {})}
          onCloseAutoFocus={backToChip}
        />
      )}
    </div>
  );
}

/** Free text: a pill field. A text that is one value can stop the flow when it's missing. */
function TemplateEditor({
  name,
  setting,
  onChange,
  flow,
  context,
  blockId,
  tree,
}: SettingFieldProps) {
  const { template, stop } = textOfSetting(setting);
  // Both the text and Stop can change in one go (Stop drops a fallback): the second change
  // must build on the first.
  const latest = useRef({ template, stop });
  useEffect(() => {
    latest.current = { template, stop };
  }, [template, stop]);
  const store = (next: { template: string; stop: boolean }) => {
    const stored = textSetting(next.template, next.stop);
    latest.current = { template: next.template, stop: stored.kind === 'value' };
    onChange(stored);
  };
  return (
    <PillField
      label={name}
      value={template}
      onChange={(next) => {
        store({ template: next, stop: latest.current.stop });
      }}
      stop={{
        value: stop,
        onChange: (next) => {
          store({ template: latest.current.template, stop: next });
        },
      }}
      side="bottom"
      groups={tree ?? valueTree(flow, context, blockId)}
      display={(expr) => displayExpr(expr, flow, context)}
      insertAs={(expr) => shortcutFor(expr, flow, context)}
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
