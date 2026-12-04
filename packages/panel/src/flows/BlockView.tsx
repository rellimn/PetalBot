import type { ReactNode } from 'react';
import type {
  Block,
  Check,
  Condition,
  Flow,
  FlowContext,
  FlowType,
  Operator,
  Problem,
  Setting,
} from '@petalbot/flows';
import { icons, PillText, type ValueGroup } from '@petalbot/ui-sdk';
import { useChoices } from '@petalbot/ui-sdk/host';
import type { TraceEntry } from './api.ts';
import { blockLines, failureTags, kindHint, type BlockLine } from './lines.ts';
import { displayExpr, readableTemplate, valueTree } from './values.ts';
import styles from './flows.module.css';

export const OPERATOR_LABELS: Readonly<Record<Operator, string>> = {
  equals: 'equals',
  atLeast: 'is at least',
  atMost: 'is at most',
  greaterThan: 'is greater than',
  lessThan: 'is less than',
  contains: 'contains',
  startsWith: 'starts with',
  matches: 'matches',
  multipleOf: 'is a multiple of',
  isSet: 'is set',
  isTrue: 'is true',
};

/** How values read on a block: its value tree (pill labels) and names for ids. */
export interface ValueView {
  readonly groups: readonly ValueGroup[];
  readonly display: (expr: string) => string;
  /** The template as the pills look it up (paths through their shortcuts). */
  readonly readable: (template: string) => string;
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

/** One `Label: value` line; a button when it starts editing (`onClick`), else plain text. */
export function Line({
  label,
  children,
  onClick,
}: {
  readonly label: string;
  readonly children?: ReactNode;
  readonly onClick?: (() => void) | undefined;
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
    <button type="button" className={styles.line} data-clickable onClick={onClick}>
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
  trace,
  detail,
}: BlockViewProps) {
  const view = valueView(flow, context, block.id);
  const hint = kindHint(block, context);
  const tags = failureTags(block);
  const lineClick = (key: string) =>
    onLine === undefined
      ? undefined
      : () => {
          onLine(block.id, key);
        };
  return (
    <div
      className={styles.block}
      data-selected={selected || undefined}
      data-trace={trace}
      data-block={block.type}
    >
      <div className={styles.blockHead}>
        <Marker kind={block.type} />
        <button
          type="button"
          className={styles.blockName}
          aria-pressed={selected}
          onClick={() => onSelect?.(block.id)}
        >
          {block.name}
        </button>
        {hint === undefined ? null : <span className={styles.kindHint}>{hint}</span>}
        {tags.length === 0 ? null : (
          <span className={styles.tags}>
            {tags.map((tag) => (
              <span key={tag} className={styles.tag}>
                {tag}
              </span>
            ))}
          </span>
        )}
      </div>
      {block.type === 'if' ? (
        block.condition.items.length === 0 ? null : (
          <ConditionLines
            condition={block.condition}
            view={view}
            {...(onLine === undefined
              ? {}
              : {
                  onCheck: (index: number) => {
                    onLine(block.id, `check:${String(index)}`);
                  },
                })}
          />
        )
      ) : (
        <BlockLines block={block} flow={flow} context={context} view={view} onLine={lineClick} />
      )}
      {problems.length > 0 ? <Problems problems={problems} /> : null}
      {detail === undefined ? null : detail}
    </div>
  );
}

function BlockLines({
  block,
  flow,
  context,
  view,
  onLine,
}: {
  readonly block: Block;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly view: ValueView;
  readonly onLine: (key: string) => (() => void) | undefined;
}) {
  const { shown } = blockLines(block, flow, context);
  if (shown.length === 0) return null;
  return (
    <div className={styles.lines}>
      {shown.map((line) => (
        <Line key={line.key} label={line.label} onClick={onLine(line.key)}>
          <LineValue line={line} context={context} view={view} />
        </Line>
      ))}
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
      return line.setting === undefined ? (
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

export function CheckLine({
  check,
  view,
  onClick,
}: {
  readonly check: Check;
  readonly view: ValueView;
  readonly onClick?: (() => void) | undefined;
}) {
  const content = (
    <>
      <SettingValue setting={check.left} view={view} />{' '}
      <span className={styles.operator}>
        {check.not ? 'not ' : ''}
        {OPERATOR_LABELS[check.op]}
      </span>
      {check.right === undefined ? null : (
        <>
          {' '}
          <SettingValue setting={check.right} view={view} />
        </>
      )}
    </>
  );
  return onClick === undefined ? (
    <p className={styles.line}>{content}</p>
  ) : (
    <button type="button" className={styles.line} data-clickable onClick={onClick}>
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
