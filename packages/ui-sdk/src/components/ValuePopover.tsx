import { useRef, useState, type ReactElement, type RefObject } from 'react';
import { formatValue, parseExpr, type FlowType, type Format } from '@petalbot/flows';
import { Add } from '../icons/icons.generated.ts';
import {
  FORMAT_LABELS,
  baseExpr,
  pillLabel,
  typeExample,
  valueSample,
} from '../values/pill-label.ts';
import {
  addableFormats,
  chainResults,
  fallbackOf,
  formatsOf,
  moveFormat,
  newFormat,
  replaceBase,
  withFallback,
  withFormats,
} from '../values/format-chain.ts';
import { findNode, typeLabel, type Fits, type ValueGroup } from '../values/values.ts';
import { Button } from './Button.tsx';
import { OutsideField } from './Field.tsx';
import { Input, Select } from './Input.tsx';
import { Menu } from './Menu.tsx';
import { Popover, type PopoverAnchor } from './Popover.tsx';
import { SearchMenu } from './SearchMenu.tsx';
import { Toggletip } from './Toggletip.tsx';
import { ChoiceInputRow, ValueInputRow, chosenOf, isChoice, withInputsOn } from './ValueInputs.tsx';
import { ValuePicker } from './ValuePicker.tsx';
import styles from './ValuePopover.module.css';

/** What "If missing" offers: a value in a text, or a setting that is one value. */
export type MissingChoices =
  | {
      readonly kind: 'text';
      /** "Stop the flow": offered when set; `allowed` is false unless the text is just this value. */
      readonly stop?: {
        readonly value: boolean;
        readonly allowed: boolean;
        readonly onChange: (stop: boolean) => void;
      };
    }
  | {
      readonly kind: 'setting';
      readonly ifMissing: 'stop' | 'empty';
      /** "Leave empty" only for optional settings. */
      readonly optional: boolean;
      readonly onChange: (ifMissing: 'stop' | 'empty') => void;
    };

export interface ValuePopoverProps {
  /** The value's stored expression (`viewers.balance viewer=user | number`). */
  readonly source: string;
  readonly onChange: (source: string) => void;
  /** Omitted where removing can't stick (a required setting that binds its default again). */
  readonly onRemove?: () => void;
  readonly groups: readonly ValueGroup[];
  /** How a value the groups don't offer reads (ids -> names). */
  readonly display?: (expr: string) => string;
  /** The samples the Show As results are computed from (the field's preview samples). */
  readonly samples: Readonly<Record<string, unknown>>;
  /** Which values "Change value..." offers. */
  readonly type: Fits;
  readonly missing: MissingChoices;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly anchor?: PopoverAnchor;
  readonly trigger?: ReactElement;
  readonly side?: 'bottom' | 'left';
  /** Where focus goes when it opens by itself (just inserted). */
  readonly initialFocus?: 'add-format' | 'inputs';
  /** "Include the number" in a "Word for the count" row: offered when set. */
  readonly onIncludeNumber?: () => void;
  /** When it closes and would focus the trigger again; preventDefault to focus elsewhere. */
  readonly onCloseAutoFocus?: (event: Event) => void;
}

const asIs = (expr: string) => expr;

/** The type of a function value. */
function callType(source: string): FlowType | undefined {
  const parsed = parseExpr(source);
  if (!parsed.ok || parsed.expr.kind !== 'call') return undefined;
  switch (parsed.expr.fn) {
    case 'random':
      return { kind: 'number', integer: true };
    case 'pick':
      return { kind: 'text' };
    case 'now':
      return { kind: 'time' };
  }
}

/**
 * Everything about one value in a text or a setting: its inputs, how it shows (a chain of
 * formats), what happens when it is missing, Change value... and Remove. Changes apply at once.
 */
export function ValuePopover({
  source,
  onChange,
  onRemove,
  groups,
  display = asIs,
  samples,
  type: fits,
  missing,
  open,
  onOpenChange,
  anchor,
  trigger,
  side,
  initialFocus,
  onIncludeNumber,
  onCloseAutoFocus,
}: ValuePopoverProps) {
  const [changing, setChanging] = useState(false);
  // Switching to the picker: the popover's focus return would close the picker at once.
  const switching = useRef(false);
  const addFormat = useRef<HTMLButtonElement>(null);
  const firstInput = useRef<HTMLDivElement>(null);
  const base = baseExpr(source);
  const node = base === undefined ? undefined : findNode(groups, base);
  const type = node?.type ?? callType(source);
  const label = pillLabel(source, groups, display);
  const inputs = node?.inputs ?? [];
  const chosen = node === undefined ? {} : chosenOf(node, source);
  const formats = formatsOf(source);
  const sample =
    inputs.length > 0 ? typeExample(type) : (valueSample(samples, source) ?? typeExample(type));
  const results = chainResults(sample, type, formats);
  const setFormats = (next: readonly Format[]) => {
    onChange(withFormats(source, next));
  };
  const positioning = {
    ...(anchor === undefined ? {} : { anchor }),
    ...(side === undefined ? {} : { side }),
  };

  if (changing) {
    return (
      <ValuePicker
        groups={groups}
        type={fits}
        display={display}
        askInputs={false}
        {...positioning}
        {...(trigger === undefined || anchor !== undefined ? {} : { trigger })}
        {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
        open
        onOpenChange={(next) => {
          if (next) return;
          setChanging(false);
          onOpenChange(false);
        }}
        onPick={(picked) => {
          const pickedBase = baseExpr(picked);
          const pickedType =
            pickedBase === undefined ? callType(picked) : findNode(groups, pickedBase)?.type;
          setChanging(false);
          onChange(replaceBase(source, picked, pickedType));
          onOpenChange(false);
        }}
      />
    );
  }

  const ofViewer = inputs.length === 1 && inputs[0]?.type.kind === 'viewer';
  return (
    <Popover
      {...(trigger === undefined ? {} : { trigger })}
      {...positioning}
      label={label.crumbs.join(' > ')}
      align="start"
      className={styles.popover}
      open={open}
      onOpenChange={onOpenChange}
      onOpenAutoFocus={(event) => {
        if (initialFocus === undefined) return;
        const target =
          initialFocus === 'inputs'
            ? firstInput.current?.querySelector<HTMLElement>('select, input, button')
            : addFormat.current;
        if (target === null || target === undefined) return;
        event.preventDefault();
        target.focus();
      }}
      onCloseAutoFocus={(event) => {
        if (switching.current) {
          switching.current = false;
          event.preventDefault();
          return;
        }
        onCloseAutoFocus?.(event);
      }}
    >
      <OutsideField>
        <div className={styles.head}>
          <span className={styles.pill} data-danger={label.valid && label.known ? undefined : ''}>
            {label.crumbs.map((crumb, at) => (
              <span key={at}>
                {at > 0 ? <span className={styles.sep}> &gt; </span> : null}
                {crumb}
              </span>
            ))}
          </span>
          {type === undefined ? null : (
            <span className={styles.type}>
              {node?.typeName ?? typeLabel(type, node?.optional ?? false)}
            </span>
          )}
          <Toggletip label={`About ${label.crumbs.join(' > ')}`}>
            {node?.description === undefined ? null : <span>{node.description} </span>}
            <code className={styles.path}>{display(base ?? source)}</code>
          </Toggletip>
        </div>

        {node === undefined || inputs.length === 0 ? null : (
          <section className={styles.section} ref={firstInput}>
            <h4>{ofViewer ? 'Of' : 'Inputs'}</h4>
            {inputs.map((input) => {
              const value = chosen[input.name] ?? '';
              const change = (next: string) => {
                onChange(withInputsOn(source, node, { ...chosen, [input.name]: next }));
              };
              return (
                <div key={input.name} className={styles.input}>
                  {isChoice(input) ? (
                    <ChoiceInputRow input={input} value={value} onChange={change} />
                  ) : (
                    <ValueInputRow
                      input={input}
                      groups={groups}
                      display={display}
                      value={value}
                      onChange={change}
                    />
                  )}
                  {!input.optional && value === '' ? (
                    <p className={styles.needs}>{`Needs ${input.label.toLowerCase()}`}</p>
                  ) : null}
                </div>
              );
            })}
          </section>
        )}

        {missing.kind !== 'text' ? null : (
          <section className={styles.section}>
            <h4>Show As</h4>
            <div className={styles.chainRow}>
              <span />
              <span className={styles.muted}>Value</span>
              <output className={styles.result}>{formatValue(sample, [], typeOption(type))}</output>
              <span />
            </div>
            {formats.map((format, at) => (
              <FormatRow
                key={`${String(at)}-${format.name}`}
                at={at}
                count={formats.length}
                format={format}
                result={results[at] ?? ''}
                onChange={(next) => {
                  setFormats(formats.map((old, index) => (index === at ? next : old)));
                }}
                onMove={(step) => {
                  setFormats(moveFormat(formats, at, step));
                }}
                onRemove={() => {
                  setFormats(formats.filter((_, index) => index !== at));
                }}
                {...(format.name === 'plural' && onIncludeNumber !== undefined
                  ? { onIncludeNumber }
                  : {})}
              />
            ))}
            <AddFormat
              buttonRef={addFormat}
              type={type}
              formats={formats}
              sample={sample}
              onAdd={(format) => {
                setFormats([...formats, format]);
              }}
            />
          </section>
        )}

        <section className={styles.section}>
          <IfMissing source={source} missing={missing} onChange={onChange} />
        </section>

        <div className={styles.footer}>
          {onRemove === undefined ? null : (
            <Button size="sm" variant="ghost" onClick={onRemove}>
              Remove
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => {
              switching.current = true;
              setChanging(true);
            }}
          >
            Change value...
          </Button>
        </div>
      </OutsideField>
    </Popover>
  );
}

const typeOption = (type: FlowType | undefined) => (type === undefined ? {} : { type });

/** One format of the chain: its number, name, words, result and a "..." menu. */
function FormatRow({
  at,
  count,
  format,
  result,
  onChange,
  onMove,
  onRemove,
  onIncludeNumber,
}: {
  readonly at: number;
  readonly count: number;
  readonly format: Format;
  readonly result: string;
  readonly onChange: (format: Format) => void;
  readonly onMove: (step: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly onIncludeNumber?: () => void;
}) {
  const words = format.name === 'count' || format.name === 'plural';
  const word = (index: number) => String(format.args[index]?.value ?? '');
  const setWord = (index: number, value: string) => {
    const args = [0, 1].map((i) => ({
      kind: 'literal' as const,
      value: i === index ? value : word(i),
    }));
    onChange({ ...format, args });
  };
  return (
    <div className={styles.formatRow}>
      <span className={styles.number}>{at + 1}</span>
      <span className={styles.formatName}>
        {FORMAT_LABELS[format.name]}
        {words ? (
          <span className={styles.words}>
            <WordInput
              label="One"
              stored={word(0)}
              onCommit={(value) => {
                setWord(0, value);
              }}
            />
            <WordInput
              label="Many"
              stored={word(1)}
              onCommit={(value) => {
                setWord(1, value);
              }}
            />
          </span>
        ) : null}
        {onIncludeNumber === undefined ? null : (
          <Button size="sm" variant="ghost" onClick={onIncludeNumber}>
            Include the number
          </Button>
        )}
      </span>
      <output className={styles.result}>{result}</output>
      <Menu
        label={`Format ${String(at + 1)} options`}
        items={[
          {
            label: 'Move up',
            disabled: at === 0,
            onSelect: () => {
              onMove(-1);
            },
          },
          {
            label: 'Move down',
            disabled: at === count - 1,
            onSelect: () => {
              onMove(1);
            },
          },
          { label: 'Remove', onSelect: onRemove },
        ]}
      />
    </div>
  );
}

/** A word of `count`/`plural`: an empty word is not stored, the last one stays until retyped. */
function WordInput({
  label,
  stored,
  onCommit,
}: {
  readonly label: string;
  readonly stored: string;
  readonly onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(stored);
  const [last, setLast] = useState(stored);
  if (last !== stored) {
    setLast(stored);
    if (draft !== '' || stored === '') setDraft(stored);
  }
  return (
    <Input
      aria-label={label}
      className={styles.word}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value);
        if (event.target.value !== '') onCommit(event.target.value);
      }}
    />
  );
}

/** "Add format": the formats that fit the end of the chain, each with its result. */
function AddFormat({
  buttonRef,
  type,
  formats,
  sample,
  onAdd,
}: {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly type: FlowType | undefined;
  readonly formats: readonly Format[];
  readonly sample: unknown;
  readonly onAdd: (format: Format) => void;
}) {
  const names = addableFormats(type, formats);
  if (names.length === 0) return null;
  const entries = names.map((name) => {
    const format = newFormat(name);
    return {
      id: name,
      label: FORMAT_LABELS[name],
      hint: chainResults(sample, type, [...formats, format]).at(-1) ?? '',
    };
  });
  return (
    <div className={styles.add}>
      <SearchMenu
        label="Formats"
        searchLabel="Search formats"
        groups={[{ id: 'formats', label: 'Formats', entries }]}
        onPick={(entry) => {
          const name = names.find((candidate) => candidate === entry.id);
          if (name !== undefined) onAdd(newFormat(name));
        }}
        trigger={
          <Button ref={buttonRef} size="sm" variant="ghost" icon={Add}>
            Add format
          </Button>
        }
      />
    </div>
  );
}

type MissingChoice = 'stop' | 'empty' | 'use';

/** "If missing": stop the flow, leave it empty, or use a text instead. */
function IfMissing({
  source,
  missing,
  onChange,
}: {
  readonly source: string;
  readonly missing: MissingChoices;
  readonly onChange: (source: string) => void;
}) {
  const fallback = fallbackOf(source);
  const [using, setUsing] = useState(false);
  if (missing.kind === 'setting') {
    return (
      <label className={styles.missing}>
        <span className={styles.missingLabel}>If missing</span>
        <Select
          aria-label="If missing"
          value={missing.ifMissing}
          onChange={(event) => {
            missing.onChange(event.target.value === 'empty' ? 'empty' : 'stop');
          }}
          options={[
            { value: 'stop', label: 'Stop the flow' },
            ...(missing.optional ? [{ value: 'empty', label: 'Leave empty' }] : []),
          ]}
        />
      </label>
    );
  }
  const { stop } = missing;
  const current: MissingChoice =
    stop?.value === true ? 'stop' : fallback !== undefined || using ? 'use' : 'empty';
  const choose = (choice: MissingChoice) => {
    setUsing(choice === 'use');
    if (choice !== 'use' && fallback !== undefined) onChange(withFallback(source, undefined));
    if (stop !== undefined && stop.value !== (choice === 'stop')) stop.onChange(choice === 'stop');
  };
  return (
    <div className={styles.missingBlock}>
      <label className={styles.missing}>
        <span className={styles.missingLabel}>If missing</span>
        <Select
          aria-label="If missing"
          value={current}
          onChange={(event) => {
            const value = event.target.value;
            choose(value === 'stop' ? 'stop' : value === 'use' ? 'use' : 'empty');
          }}
          options={[
            ...(stop === undefined
              ? []
              : [
                  {
                    value: 'stop',
                    label: stop.allowed
                      ? 'Stop the flow'
                      : 'Stop the flow (only when the text is just this value)',
                    disabled: !stop.allowed,
                  },
                ]),
            { value: 'empty', label: 'Leave empty' },
            { value: 'use', label: 'Use:' },
          ]}
        />
      </label>
      {current === 'use' ? (
        <Input
          aria-label="Text if missing"
          value={fallback ?? ''}
          onChange={(event) => {
            setUsing(true);
            onChange(
              withFallback(source, event.target.value === '' ? undefined : event.target.value),
            );
          }}
        />
      ) : null}
    </div>
  );
}
