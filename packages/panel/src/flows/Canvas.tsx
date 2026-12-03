import type { ReactNode } from 'react';
import {
  paramType,
  type Block,
  type Check,
  type Condition,
  type Flow,
  type FlowContext,
  type FlowField,
  type FlowType,
  type Operator,
  type Problem,
  type Setting,
  type Trigger,
} from '@petalbot/flows';
import { useChoices } from '@petalbot/ui-sdk/host';
import type { TraceEntry } from './api.ts';
import type { LaneRef } from './blocks.ts';
import { displayExpr, foldsAway, templateParts, triggerLabel, triggersLabel } from './values.ts';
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

export interface CanvasProps {
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly problems: readonly Problem[];
  readonly selected?: string;
  readonly onSelect?: (id: string) => void;
  /** Edit mode: "+ Add" slots in every lane. */
  readonly editing?: { readonly addSlot: (at: LaneRef, index: number) => ReactNode };
  /** A run's trace by block id: markers show what ran. */
  readonly trace?: ReadonlyMap<string, TraceEntry>;
  /** Extra content under a block (the runs page shows what it used and gave). */
  readonly detail?: (block: Block) => ReactNode;
  /** Accessible name of the canvas. Default "Flow". */
  readonly label?: string;
  /** Extra content under the trigger (the runs page shows the trigger values). */
  readonly start?: ReactNode;
}

/** The flow as one stem: the trigger, then the blocks in the order they run. */
export function Canvas(props: CanvasProps) {
  const { flow, problems } = props;
  const flowProblems = problems.filter((p) => p.blockId === undefined);
  return (
    <div className={styles.canvas} aria-label={props.label ?? 'Flow'} role="group">
      <div className={styles.lane} data-depth={0}>
        <TriggerRow {...props} />
        {flowProblems.length > 0 ? <Problems problems={flowProblems} /> : null}
        <Lane blocks={flow.blocks} at={{ lane: 'root' }} depth={0} props={props} />
        <div className={styles.end}>
          <span className={styles.marker} data-shape="end" aria-hidden />
        </div>
      </div>
    </div>
  );
}

function TriggerRow(props: CanvasProps) {
  const { flow, context, selected, onSelect } = props;
  const isSubflow = flow.kind === 'subflow';
  const lines: ReactNode[] = [];
  if (isSubflow) {
    for (const input of flow.inputs) {
      lines.push(
        <Line key={`in:${input.name}`} name={input.name}>
          <span className={styles.muted}>{input.type}</span>
        </Line>,
      );
    }
    for (const output of flow.outputs) {
      lines.push(
        <Line key={`out:${output.name}`} name={`gives ${output.name}`}>
          <span className={styles.muted}>{output.type}</span>
        </Line>,
      );
    }
  } else {
    const several = flow.triggers.length > 1;
    flow.triggers.forEach((entry, index) => {
      const id = `trigger:${String(index)}`;
      const label = triggerLabel(entry, context.catalog, context.variables);
      if (several) {
        lines.push(
          <button
            key={id}
            type="button"
            className={styles.entry}
            aria-label={`Trigger ${String(index + 1)}: ${label}`}
            aria-pressed={selected === id}
            onClick={() => onSelect?.(id)}
          >
            {label}
          </button>,
        );
      }
      lines.push(...entryLines(entry, index, flow, context));
    });
  }
  if (!isSubflow && flow.oneAtATime) {
    lines.push(<Line key="one" name="one at a time" />);
  }
  return (
    <div className={styles.row} data-selected={selected === 'trigger' || undefined}>
      <span className={styles.marker} data-shape="petal" aria-hidden />
      <button
        type="button"
        className={styles.rowHead}
        aria-pressed={selected === 'trigger'}
        onClick={() => onSelect?.('trigger')}
      >
        <span className={styles.rowName}>
          {isSubflow ? 'Inputs' : triggersLabel(flow.triggers, context.catalog, context.variables)}
        </span>
        <span className={styles.rowPlugin}>{isSubflow ? 'subflow' : 'starts when'}</span>
      </button>
      {lines.length > 0 ? <div className={styles.lines}>{lines}</div> : null}
      {props.start === undefined ? null : <div className={styles.traceDetail}>{props.start}</div>}
    </div>
  );
}

/** A trigger's filter values and "Only when" checks, as lines under the trigger. */
function entryLines(
  trigger: Trigger,
  index: number,
  flow: Flow,
  context: FlowContext,
): ReactNode[] {
  const lines: ReactNode[] = [];
  if (trigger.type === 'event') {
    const found = context.catalog.triggers.find((t) => t.id === trigger.event);
    for (const [key, fixed] of Object.entries(trigger.filter)) {
      lines.push(
        <Line key={`${String(index)}:${key}`} name={found?.filter[key]?.label ?? key}>
          <FixedValue value={fixed} type={found?.filter[key]?.type} />
        </Line>,
      );
    }
  }
  if ((trigger.type === 'event' || trigger.type === 'variable') && trigger.onlyWhen) {
    if (trigger.onlyWhen.items.length > 0) {
      lines.push(
        <div key={`${String(index)}:only`} className={styles.onlyWhen}>
          <span className={styles.lineKey}>only when</span>
          <ConditionLines condition={trigger.onlyWhen} flow={flow} context={context} />
        </div>,
      );
    }
  }
  return lines;
}

function Lane({
  blocks,
  at,
  depth,
  props,
}: {
  readonly blocks: readonly Block[];
  readonly at: LaneRef;
  readonly depth: number;
  readonly props: CanvasProps;
}) {
  const slot = props.editing?.addSlot;
  return (
    <>
      {blocks.map((block) => (
        <BlockRow key={block.id} block={block} depth={depth} props={props} />
      ))}
      {slot ? slot(at, blocks.length) : null}
    </>
  );
}

function Nested({
  label,
  blocks,
  at,
  depth,
  props,
  failure = false,
}: {
  readonly label?: string;
  readonly blocks: readonly Block[];
  readonly at: LaneRef;
  readonly depth: number;
  readonly props: CanvasProps;
  readonly failure?: boolean;
}) {
  const shown = Math.min(depth, 3);
  return (
    <div
      className={styles.nested}
      data-depth={shown === 3 && depth % 2 === 0 ? 2 : shown}
      data-deep={depth >= 3 || undefined}
      data-failure={failure || undefined}
    >
      {label === undefined ? null : <p className={styles.laneLabel}>{label}</p>}
      <div className={styles.lane}>
        <Lane blocks={blocks} at={at} depth={depth} props={props} />
        {failure ? <p className={styles.stopsHere}>The flow stops here</p> : null}
      </div>
    </div>
  );
}

const SHAPES: Readonly<Record<Block['type'], string>> = {
  step: 'step',
  if: 'if',
  forEach: 'loop',
  repeat: 'loop',
  wait: 'control',
  stop: 'control',
  fail: 'control',
  runSubflow: 'step',
  setOutput: 'control',
  setVariable: 'control',
  addVariable: 'control',
  resetVariable: 'control',
};

function failureTag(block: Block): string | undefined {
  const tags: string[] = [];
  if ('onFailure' in block) {
    // An If fails only when a check can't be read; a false check goes to Else.
    const prefix = block.type === 'if' ? 'if unreadable' : 'on fail';
    if (block.onFailure.mode === 'continue')
      tags.push(block.type === 'if' ? `${prefix}: continue` : 'continue on fail');
    if (block.onFailure.mode === 'handle') {
      const count = block.onFailure.blocks.length;
      tags.push(`${prefix}: ${String(count)} ${count === 1 ? 'step' : 'steps'}`);
    }
  }
  if (block.type === 'step' && block.retry !== undefined) {
    tags.push(`retry ${String(block.retry.times)}x`);
  }
  return tags.length === 0 ? undefined : tags.join(', ');
}

function traceState(entry: TraceEntry | undefined): string {
  if (entry === undefined) return 'not-run';
  if (entry.status === 'skipped') return 'not-run';
  if (entry.status === 'ok') return 'ran';
  const reason = entry.failure?.reason;
  return reason === 'platform-error' || reason === 'rate-limited' || reason === 'error'
    ? 'error'
    : 'outcome';
}

function BlockRow({
  block,
  depth,
  props,
}: {
  readonly block: Block;
  readonly depth: number;
  readonly props: CanvasProps;
}) {
  const { flow, context, problems, selected, onSelect, trace, detail } = props;
  const step =
    block.type === 'step'
      ? context.catalog.steps.find(
          (s) => s.plugin === block.call.plugin && s.member === block.call.member,
        )
      : undefined;
  const plugin =
    block.type === 'step'
      ? step
        ? block.call.plugin
        : `${block.call.plugin}.${block.call.member}`
      : undefined;
  const tag = failureTag(block);
  const own = problems.filter((p) => p.blockId === block.id);
  const state = trace === undefined ? undefined : traceState(trace.get(block.id));
  return (
    <div
      className={styles.row}
      data-selected={selected === block.id || undefined}
      data-trace={state}
      data-block={block.type}
    >
      <span className={styles.marker} data-shape={SHAPES[block.type]} aria-hidden />
      <button
        type="button"
        className={styles.rowHead}
        aria-pressed={selected === block.id}
        onClick={() => onSelect?.(block.id)}
      >
        <span className={styles.rowName}>{block.name}</span>
        {tag === undefined ? null : <span className={styles.tag}>{tag}</span>}
        {plugin === undefined ? null : <span className={styles.rowPlugin}>{plugin}</span>}
      </button>
      <BlockLines block={block} flow={flow} context={context} />
      {own.length > 0 ? <Problems problems={own} /> : null}
      {detail ? detail(block) : null}
      <BlockLanes block={block} depth={depth} props={props} />
    </div>
  );
}

function BlockLanes({
  block,
  depth,
  props,
}: {
  readonly block: Block;
  readonly depth: number;
  readonly props: CanvasProps;
}) {
  const lanes: ReactNode[] = [];
  if (block.type === 'if') {
    lanes.push(
      <Nested
        key="then"
        label="Then"
        blocks={block.then}
        at={{ parentId: block.id, lane: 'then' }}
        depth={depth + 1}
        props={props}
      />,
      <Nested
        key="else"
        label="Else"
        blocks={block.else}
        at={{ parentId: block.id, lane: 'else' }}
        depth={depth + 1}
        props={props}
      />,
    );
  }
  if (block.type === 'forEach' || block.type === 'repeat') {
    lanes.push(
      <Nested
        key="body"
        blocks={block.body}
        at={{ parentId: block.id, lane: 'body' }}
        depth={depth + 1}
        props={props}
      />,
    );
  }
  if ('onFailure' in block && block.onFailure.mode === 'handle') {
    lanes.push(
      <Nested
        key="failure"
        label="If this fails"
        blocks={block.onFailure.blocks}
        at={{ parentId: block.id, lane: 'failure' }}
        depth={depth + 1}
        props={props}
        failure
      />,
    );
  }
  return lanes.length === 0 ? null : <>{lanes}</>;
}

function Line({ name, children }: { readonly name: string; readonly children?: ReactNode }) {
  return (
    <p className={styles.line}>
      <span className={styles.lineKey}>
        {name}
        {children === undefined ? '' : ':'}
      </span>{' '}
      {children}
    </p>
  );
}

function BlockLines({
  block,
  flow,
  context,
}: {
  readonly block: Block;
  readonly flow: Flow;
  readonly context: FlowContext;
}) {
  const show = (key: string, setting: Setting | undefined, field?: FlowField) =>
    setting === undefined ||
    (field !== undefined && foldsAway(block, field, setting, flow, context)) ? null : (
      <Line key={key} name={field?.label ?? key}>
        <SettingValue setting={setting} type={field?.type} flow={flow} context={context} />
      </Line>
    );
  let lines: ReactNode[] = [];
  switch (block.type) {
    case 'step': {
      const step = context.catalog.steps.find(
        (s) => s.plugin === block.call.plugin && s.member === block.call.member,
      );
      lines = step
        ? Object.entries(step.inputs).map(([key, field]) => show(key, block.settings[key], field))
        : Object.entries(block.settings).map(([key, setting]) => show(key, setting));
      break;
    }
    case 'if':
      return <ConditionLines condition={block.condition} flow={flow} context={context} />;
    case 'forEach':
      lines = [show('list', block.list)];
      break;
    case 'repeat':
      lines = [show('times', block.times)];
      break;
    case 'wait':
      lines = [show('seconds', block.seconds)];
      break;
    case 'fail':
      lines = [show('reason', block.reason)];
      break;
    case 'setOutput':
      lines = [
        <Line key="output" name="output">
          {block.output}
        </Line>,
        show('value', block.value),
      ];
      break;
    case 'runSubflow': {
      const subflow = context.flows.find((f) => f.id === block.subflow);
      lines = (subflow?.inputs ?? []).map((input) =>
        show(input.name, block.inputs[input.name], {
          type: paramType(input.type),
          optional: false,
          label: input.name,
        }),
      );
      break;
    }
    case 'setVariable':
    case 'addVariable':
    case 'resetVariable': {
      const variable = context.variables.find((v) => v.id === block.variable);
      lines = [
        <Line key="variable" name="variable">
          <span className={styles.token}>vars.{variable?.name ?? 'unknown'}</span>
        </Line>,
        block.viewer === undefined ? null : show('viewer', block.viewer),
        block.type === 'setVariable' ? show('value', block.value) : null,
        block.type === 'addVariable' ? show('amount', block.amount) : null,
      ];
      break;
    }
    case 'stop':
      break;
  }
  const shown = lines.filter((line) => line !== null);
  return shown.length === 0 ? null : <div className={styles.lines}>{shown}</div>;
}

const isCheck = (item: Check | Condition): item is Check => 'op' in item;

export function ConditionLines({
  condition,
  flow,
  context,
}: {
  readonly condition: Condition;
  readonly flow: Flow;
  readonly context: FlowContext;
}) {
  return (
    <div className={styles.lines}>
      <p className={styles.line}>
        <span className={styles.lineKey}>
          {condition.not ? 'not ' : ''}
          {condition.match === 'all' ? 'all of' : 'any of'}
        </span>
      </p>
      <div className={styles.checks}>
        {condition.items.map((item, index) =>
          isCheck(item) ? (
            <CheckLine key={index} check={item} flow={flow} context={context} />
          ) : (
            <ConditionLines key={index} condition={item} flow={flow} context={context} />
          ),
        )}
      </div>
    </div>
  );
}

export function CheckLine({
  check,
  flow,
  context,
}: {
  readonly check: Check;
  readonly flow: Flow;
  readonly context: FlowContext;
}) {
  return (
    <p className={styles.line}>
      <SettingValue setting={check.left} flow={flow} context={context} />
      <span className={styles.operator}>
        {check.not ? 'not ' : ''}
        {OPERATOR_LABELS[check.op]}
      </span>
      {check.right === undefined ? null : (
        <SettingValue setting={check.right} flow={flow} context={context} />
      )}
    </p>
  );
}

export function SettingValue({
  setting,
  type,
  flow,
  context,
}: {
  readonly setting: Setting;
  readonly type?: FlowType | undefined;
  readonly flow: Flow;
  readonly context: FlowContext;
}) {
  switch (setting.kind) {
    case 'fixed':
      return <FixedValue value={setting.value} type={type} />;
    case 'value':
      return <ValueToken expr={setting.expr} flow={flow} context={context} />;
    case 'text':
      return <TemplateText template={setting.template} flow={flow} context={context} />;
  }
}

export function ValueToken({
  expr,
  flow,
  context,
}: {
  readonly expr: string;
  readonly flow: Flow;
  readonly context: FlowContext;
}) {
  return <span className={styles.token}>{displayExpr(expr, flow, context)}</span>;
}

export function TemplateText({
  template,
  flow,
  context,
}: {
  readonly template: string;
  readonly flow: Flow;
  readonly context: FlowContext;
}) {
  return (
    <span className={styles.template}>
      &quot;
      {templateParts(template, flow, context).map((part, index) =>
        'text' in part ? (
          <span key={index}>{part.text}</span>
        ) : (
          <span key={index} className={styles.token}>
            {`{${part.shown}}`}
          </span>
        ),
      )}
      &quot;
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
