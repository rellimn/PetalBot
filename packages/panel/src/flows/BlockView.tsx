import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  Block,
  Check,
  Condition,
  Flow,
  FlowContext,
  FlowType,
  Problem,
  Setting,
} from '@petalbot/flows';
import { icons, Input, PillText, Tag, Toggletip, type ValueGroup } from '@petalbot/ui-sdk';
import { useChoices } from '@petalbot/ui-sdk/host';
import { formatStamp } from '@petalbot/flows';
import { useTimeZone } from '../app/instance-settings.ts';
import type { TraceEntry } from './api.ts';
import { operatorLabel, rightType } from './conditions.ts';
import { blockLines, failureTags, fieldsOf, kindHint, type BlockLine } from './lines.ts';
import { BlockMenu, FailurePopover } from './BlockMenu.tsx';
import { updateBlock } from './blocks.ts';
import { LineEditor } from './LineEditor.tsx';
import { lineId, useDismiss, useRoving, type OpenLine } from './open-line.ts';
import { displayExpr, pluginName, readableTemplate, settingType, valueTree } from './values.ts';
import styles from './flows.module.css';

/** How values read on a block: its value tree (pill labels) and names for ids. */
export interface ValueView {
  readonly groups: readonly ValueGroup[];
  readonly display: (expr: string) => string;
  /** The template as the pills look it up (paths through their shortcuts). */
  readonly readable: (template: string) => string;
  /** A setting's type where the block reads it (operators and fixed times in checks). */
  readonly typeOf: (setting: Setting) => FlowType | undefined;
}

/** The value view of block `blockId` (undefined: the trigger's values, as the flow starts). */
export function valueView(
  flow: Flow,
  context: FlowContext,
  blockId: string | undefined,
): ValueView {
  return {
    groups: valueTree(flow, context, blockId),
    display: (expr) => displayExpr(expr, flow, context),
    readable: (template) => readableTemplate(template, flow, context),
    typeOf: (setting) => settingType(setting, flow, context, blockId),
  };
}

/** A stored template (or one `{value}`) as text with pills. */
export function Pills({ text, view }: { readonly text: string; readonly view: ValueView }) {
  return <PillText text={view.readable(text)} groups={view.groups} display={view.display} />;
}

type MarkerKind = Block['type'] | 'trigger' | 'end';

/** Basic shapes at the start of a block: what kind of block it is. */
export function Marker({ kind }: { readonly kind: MarkerKind }) {
  switch (kind) {
    case 'trigger':
      return <icons.Triangle aria-hidden className={styles.markTrigger} />;
    case 'step':
    case 'runSubflow':
      return <icons.Circle aria-hidden className={styles.mark} />;
    case 'if':
      return <icons.Square aria-hidden className={styles.markIf} />;
    case 'forEach':
    case 'repeat':
      return <icons.CircleDot aria-hidden className={styles.mark} />;
    case 'end':
      return <icons.Dot aria-hidden className={styles.markEnd} />;
    default:
      return <icons.Square aria-hidden className={styles.mark} />;
  }
}

/**
 * One `Label: value` line; a button when it starts editing (`onClick`), else plain text. `id`
 * (`lineId`) finds it again after it closes; buttons take part in the block's arrow keys.
 */
export function Line({
  label,
  children,
  onClick,
  id,
}: {
  readonly label: string;
  readonly children?: ReactNode;
  readonly onClick?: (() => void) | undefined;
  readonly id?: string | undefined;
}) {
  const content = (
    <>
      <span className={styles.lineKey}>
        {label}
        {children === undefined ? '' : ':'}
      </span>{' '}
      {children}
    </>
  );
  return onClick === undefined ? (
    <p className={styles.line}>{content}</p>
  ) : (
    <button
      type="button"
      className={styles.line}
      data-clickable
      data-rove={id}
      data-line={id}
      onClick={onClick}
    >
      {content}
    </button>
  );
}

export function traceState(entry: TraceEntry | undefined): string {
  if (entry === undefined) return 'not-run';
  if (entry.status === 'skipped') return 'not-run';
  if (entry.status === 'ok') return 'ran';
  const reason = entry.failure?.reason;
  return reason === 'platform-error' || reason === 'rate-limited' || reason === 'error'
    ? 'error'
    : 'outcome';
}

export interface BlockViewProps {
  readonly block: Block;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly problems: readonly Problem[];
  readonly selected: boolean;
  readonly onSelect?: ((id: string) => void) | undefined;
  /** Editors: a click on a line (its key from `lines.ts`, `check:<index>` for an If's checks). */
  readonly onLine?: ((target: string, key: string) => void) | undefined;
  /** The page's open line; this block shows it in place when it is one of its own. */
  readonly open?: OpenLine | undefined;
  /** Closes the open line (Escape: the focus goes back to the line). */
  readonly onClose?: ((by: 'escape' | 'outside') => void) | undefined;
  /** Edit mode: the changed flow. */
  readonly onChange?: ((flow: Flow) => void) | undefined;
  /** An If's checks (`ConditionBlock`), drawn where other blocks have their lines. */
  readonly checks?: ReactNode;
  /** Edit mode: Remove in the block's "..." (the page asks first when steps hang off it). */
  readonly onRemove?: ((block: Block) => void) | undefined;
  /** A run's state of this block (`traceState`); undefined outside the Runs tab. */
  readonly trace?: string | undefined;
  readonly detail?: ReactNode;
}

/** One block: its marker, name, kind hint and tags, then its lines, problems and run detail. */
export function BlockView({
  block,
  flow,
  context,
  problems,
  selected,
  onSelect,
  onLine,
  open,
  onClose,
  onChange,
  onRemove,
  checks,
  trace,
  detail,
}: BlockViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const tagsRef = useRef<HTMLSpanElement>(null);
  const [tagFailure, setTagFailure] = useState(false);
  const roving = useRoving(ref);
  const view = valueView(flow, context, block.id);
  const hint = kindHint(block, context);
  const tags = failureTags(block);
  const openKey = open?.target === block.id && onChange !== undefined ? open.key : undefined;
  const lineClick = (key: string) =>
    onLine === undefined
      ? undefined
      : () => {
          onLine(block.id, key);
        };
  // Problems about the open line show in its field, not twice.
  const own = problems.filter((p) => openKey === undefined || p.field !== openKey);
  const editor =
    openKey === undefined || onChange === undefined
      ? undefined
      : {
          key: openKey,
          problems: problems.filter((p) => p.field === openKey),
          onChange,
          onClose: (by: 'escape' | 'outside') => onClose?.(by),
        };
  const edit =
    onChange === undefined
      ? undefined
      : (next: Block) => {
          onChange({ ...flow, blocks: updateBlock(flow.blocks, block.id, () => next) });
        };
  const menu =
    selected && onChange !== undefined && onRemove !== undefined ? (
      <BlockMenu
        block={block}
        flow={flow}
        context={context}
        hidden={blockLines(block, flow, context).hidden}
        onChange={onChange}
        onOpen={(key) => onLine?.(block.id, key)}
        onRemove={onRemove}
      />
    ) : undefined;
  return (
    <div
      ref={ref}
      className={styles.block}
      data-selected={selected || undefined}
      data-trace={trace}
      data-block={block.type}
      onKeyDown={roving.onKeyDown}
    >
      <div className={styles.blockHead}>
        <Marker kind={block.type} />
        {openKey === 'name' && edit !== undefined ? (
          <RenameInput
            name={block.name}
            onRename={(name) => {
              edit({ ...block, name });
            }}
            onClose={(by) => onClose?.(by)}
          />
        ) : (
          <button
            type="button"
            className={styles.blockName}
            aria-pressed={selected}
            data-rove="name"
            data-line={lineId({ target: block.id, key: 'name' })}
            onClick={() => onSelect?.(block.id)}
          >
            {block.name}
          </button>
        )}
        {selected ? <BlockInfo block={block} context={context} /> : null}
        {hint === undefined ? null : <span className={styles.kindHint}>{hint}</span>}
        {tags.length === 0 && menu === undefined ? null : (
          <span className={styles.headEnd}>
            <span ref={tagsRef} className={styles.headTags}>
              {tags.map((tag) =>
                edit === undefined ? (
                  <Tag key={tag} variant="outline">
                    {tag}
                  </Tag>
                ) : (
                  <button
                    key={tag}
                    type="button"
                    className={styles.tagButton}
                    aria-label={tag}
                    onClick={() => {
                      setTagFailure(true);
                    }}
                  >
                    <Tag variant="outline">{tag}</Tag>
                  </button>
                ),
              )}
            </span>
            {menu}
          </span>
        )}
        {edit === undefined || tags.length === 0 ? null : (
          <FailurePopover
            block={block}
            context={context}
            anchor={tagsRef}
            open={tagFailure}
            onOpenChange={setTagFailure}
            onChange={edit}
          />
        )}
      </div>
      {block.type === 'if' ? (
        checks
      ) : (
        <BlockLines
          block={block}
          flow={flow}
          context={context}
          view={view}
          onLine={lineClick}
          editor={editor}
        />
      )}
      {own.length > 0 ? <Problems problems={own} /> : null}
      {detail === undefined ? null : detail}
    </div>
  );
}

/**
 * Rename in place: Enter or a click outside keeps the name, Escape goes back to the name it had
 * when it opened; an empty name keeps that name too.
 */
function RenameInput({
  name,
  onRename,
  onClose,
}: {
  readonly name: string;
  readonly onRename: (name: string) => void;
  readonly onClose: (by: 'escape' | 'outside') => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [before] = useState(name);
  const finish = (by: 'escape' | 'outside', keep: boolean) => {
    const value = ref.current?.value.trim() ?? '';
    if (!keep || value === '') onRename(before);
    onClose(by);
  };
  // Opens with the name selected, ready to type over.
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  useDismiss(
    ref,
    (by) => {
      finish(by, by === 'outside');
    },
    false,
  );
  return (
    <Input
      ref={ref}
      aria-label="Step name"
      className={styles.renameInput}
      value={name}
      maxLength={60}
      onChange={(event) => {
        onRename(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          // Back to the name button, as after Escape.
          finish('escape', true);
        }
      }}
    />
  );
}

/** The (i) of the selected step: its description and its plugin; control blocks have none. */
function BlockInfo({ block, context }: { readonly block: Block; readonly context: FlowContext }) {
  if (block.type !== 'step') return null;
  const step = context.catalog.steps.find(
    (s) => s.plugin === block.call.plugin && s.member === block.call.member,
  );
  return (
    <Toggletip label={`About ${block.name}`}>
      {step?.description === undefined ? null : <>{step.description} </>}
      From {pluginName(context.catalog, block.call.plugin)}.
    </Toggletip>
  );
}

interface LineEditing {
  readonly key: string;
  readonly problems: readonly Problem[];
  readonly onChange: (flow: Flow) => void;
  readonly onClose: (by: 'escape' | 'outside') => void;
}

function BlockLines({
  block,
  flow,
  context,
  view,
  onLine,
  editor,
}: {
  readonly block: Block;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly view: ValueView;
  readonly onLine: (key: string) => (() => void) | undefined;
  readonly editor: LineEditing | undefined;
}) {
  const { shown, hidden } = blockLines(block, flow, context);
  // A hidden line opened through More settings shows at its place while it is open.
  const revealed = hidden.filter((line) => line.key === editor?.key);
  const order = fieldsOf(block, context, flow).map((field) => field.key);
  const lines =
    revealed.length === 0
      ? shown
      : [...shown, ...revealed].toSorted((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  if (lines.length === 0) return null;
  return (
    <div className={styles.lines}>
      {lines.map((line) =>
        line.key === editor?.key ? (
          <LineEditor
            // Stable while typing: every keystroke re-renders from the draft.
            key={`${block.id}:${line.key}`}
            block={block}
            line={line}
            flow={flow}
            context={context}
            problems={editor.problems}
            onChange={editor.onChange}
            onClose={editor.onClose}
          />
        ) : (
          <Line
            key={line.key}
            label={line.label}
            onClick={onLine(line.key)}
            id={lineId({ target: block.id, key: line.key })}
          >
            <LineValue line={line} context={context} view={view} />
          </Line>
        ),
      )}
    </div>
  );
}

function LineValue({
  line,
  context,
  view,
}: {
  readonly line: BlockLine;
  readonly context: FlowContext;
  readonly view: ValueView;
}) {
  switch (line.kind) {
    case 'setting':
      return line.setting === undefined ||
        (line.setting.kind === 'text' && line.setting.template === '' && !line.field.optional) ? (
        <span className={styles.muted}>Not set</span>
      ) : (
        <SettingValue setting={line.setting} type={line.field.type} view={view} />
      );
    case 'variable':
      return <Pills text={`{vars.#${line.variableId}}`} view={view} />;
    case 'subflow':
      return (
        <span className={styles.fixed}>
          {context.flows.find((f) => f.id === line.subflowId)?.name ?? 'Not set'}
        </span>
      );
    case 'output':
      return <span className={styles.fixed}>{line.output === '' ? 'Not set' : line.output}</span>;
  }
}

const isCheck = (item: Check | Condition): item is Check => 'op' in item;

/**
 * Checks in the compact notation: "all of" / "any of", one check per line, groups indented.
 * `lead` names the list ("Only when"); `onCheck` makes each top-level item a button.
 */
export function ConditionLines({
  condition,
  view,
  lead,
  onCheck,
}: {
  readonly condition: Condition;
  readonly view: ValueView;
  readonly lead?: string;
  readonly onCheck?: (index: number) => void;
}) {
  const match = `${condition.not ? 'not ' : ''}${condition.match === 'all' ? 'all of' : 'any of'}`;
  return (
    <div className={styles.lines}>
      <p className={styles.line}>
        <span className={styles.lineKey}>{lead === undefined ? match : `${lead}, ${match}:`}</span>
      </p>
      <div className={styles.checks}>
        {condition.items.map((item, index) => {
          const click =
            onCheck === undefined
              ? undefined
              : () => {
                  onCheck(index);
                };
          return isCheck(item) ? (
            <CheckLine key={index} check={item} view={view} onClick={click} />
          ) : (
            // A group's checks all stand for the group (its index at the top).
            <ConditionLines
              key={index}
              condition={item}
              view={view}
              {...(click === undefined ? {} : { onCheck: click })}
            />
          );
        })}
      </div>
    </div>
  );
}

/**
 * One check: `value operator comparison`; times read "is before" / "is after" and show in the
 * instance's time zone. A button when it opens (`onClick`); `id` (`lineId`) finds it again.
 */
export function CheckLine({
  check,
  view,
  onClick,
  id,
}: {
  readonly check: Check;
  readonly view: ValueView;
  readonly onClick?: (() => void) | undefined;
  readonly id?: string | undefined;
}) {
  const left = view.typeOf(check.left);
  const content = (
    <>
      {check.left.kind === 'fixed' && check.left.value === '' ? (
        <span className={styles.muted}>Not set</span>
      ) : (
        <SettingValue setting={check.left} view={view} />
      )}{' '}
      <span className={styles.operator}>
        {check.not ? 'not ' : ''}
        {operatorLabel(check.op, left)}
      </span>
      {check.right === undefined ? null : (
        <>
          {' '}
          <SettingValue setting={check.right} type={rightType(check.op, left)} view={view} />
        </>
      )}
    </>
  );
  return onClick === undefined ? (
    <p className={styles.line}>{content}</p>
  ) : (
    <button
      type="button"
      className={styles.line}
      data-clickable
      data-rove={id}
      data-line={id}
      onClick={onClick}
    >
      {content}
    </button>
  );
}

/** A setting's value: a pill, a text with pills in muted quotes, or a fixed value. */
export function SettingValue({
  setting,
  type,
  view,
}: {
  readonly setting: Setting;
  readonly type?: FlowType | undefined;
  readonly view: ValueView;
}) {
  switch (setting.kind) {
    case 'fixed':
      return <FixedValue value={setting.value} type={type} />;
    case 'value':
      return <ValueToken expr={setting.expr} view={view} />;
    case 'text':
      return <TemplateText template={setting.template} view={view} />;
  }
}

export function ValueToken({ expr, view }: { readonly expr: string; readonly view: ValueView }) {
  return <Pills text={`{${expr}}`} view={view} />;
}

export function TemplateText({
  template,
  view,
}: {
  readonly template: string;
  readonly view: ValueView;
}) {
  return (
    <span className={styles.template}>
      <span className={styles.quote}>&quot;</span>
      <Pills text={template} view={view} />
      <span className={styles.quote}>&quot;</span>
    </span>
  );
}

/** A fixed value; choices show their label (falling back to the stored value). */
export function FixedValue({
  value,
  type,
}: {
  readonly value: unknown;
  readonly type?: FlowType | undefined;
}) {
  const rpc = type?.kind === 'text' ? type.choice : undefined;
  const choices = useChoices(rpc);
  const timeZone = useTimeZone();
  if (type?.kind === 'time' && typeof value === 'number') {
    return <span className={styles.fixed}>{formatStamp(value, timeZone)}</span>;
  }
  if (rpc !== undefined && typeof value === 'string') {
    const label = choices.data?.find((choice) => choice.value === value)?.label;
    return <span className={styles.fixed}>{label ?? value}</span>;
  }
  return <span className={styles.fixed}>{fixedText(value)}</span>;
}

export function fixedText(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const target = value as { connection?: unknown; platform?: unknown };
    if (typeof target.connection === 'string') return target.connection;
    if (typeof target.platform === 'string') return `any ${target.platform} connection`;
  }
  // Typed as string, but undefined for undefined.
  const json = JSON.stringify(value) as string | undefined;
  return json ?? '';
}

export function Problems({ problems }: { readonly problems: readonly Problem[] }) {
  return (
    <ul className={styles.problemList}>
      {problems.map((problem, index) => (
        <li key={index} data-severity={problem.severity}>
          {problem.message}
        </li>
      ))}
    </ul>
  );
}
