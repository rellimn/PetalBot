import type { ReactNode } from 'react';
import type { Block, Flow, FlowContext, Problem } from '@petalbot/flows';
import type { TraceEntry } from './api.ts';
import { updateBlock, type LaneRef } from './blocks.ts';
import { ConditionBlock } from './ConditionEditor.tsx';
import { TriggerBlock } from './TriggerBlock.tsx';
import type { OpenLine } from './open-line.ts';
import { BlockView, Marker, Pills, traceState, valueView } from './BlockView.tsx';
import styles from './flows.module.css';

export {
  CheckLine,
  ConditionLines,
  FixedValue,
  Problems,
  SettingValue,
  valueView,
  type ValueView,
} from './BlockView.tsx';

export interface CanvasProps {
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly problems: readonly Problem[];
  readonly selected?: string | undefined;
  readonly onSelect?: (id: string) => void;
  /** Edit mode: an "Add step" slot at the end of every lane. */
  readonly editing?: { readonly addSlot: (at: LaneRef, index: number) => ReactNode };
  /**
   * Editors: a click on a line. `target` is a block id, `trigger` or `trigger:<index>`; `key` the
   * line's key (`lines.ts`), `onlyWhen` for "Only when", `check:<index>` for an If's check.
   * Without it lines are plain text.
   */
  readonly onLine?: (target: string, key: string) => void;
  /** The open line (edit mode), shown in place by its block. */
  readonly open?: OpenLine | undefined;
  readonly onClose?: (by: 'escape' | 'outside') => void;
  /** Edit mode: the changed flow. */
  readonly onChange?: (flow: Flow) => void;
  /** Edit mode: Remove in a block's "...". */
  readonly onRemove?: (block: Block) => void;
  /** A run's trace by block id: what ran, failed or didn't run. */
  readonly trace?: ReadonlyMap<string, TraceEntry>;
  /** Extra content under a block (the runs page shows what it used and gave). */
  readonly detail?: (block: Block) => ReactNode;
  /** Accessible name of the canvas. Default "Flow". */
  readonly label?: string;
  /** Extra content under the trigger (the runs page shows the trigger values). */
  readonly start?: ReactNode;
}

/** The flow as blocks on the page: the trigger, then the blocks in the order they run. */
export function Canvas(props: CanvasProps) {
  const { flow, editing } = props;
  return (
    <div className={styles.canvas} aria-label={props.label ?? 'Flow'} role="group">
      <TriggerBlock {...props} />
      {flow.blocks.map((block) => (
        <BlockWithLanes key={block.id} block={block} props={props} />
      ))}
      {editing ? editing.addSlot({ lane: 'root' }, flow.blocks.length) : null}
      <div className={styles.endOfFlow}>
        <Marker kind="end" />
      </div>
    </div>
  );
}

/** A block, then what hangs off it: its lanes in brackets, its End row, its failure steps. */
function BlockWithLanes({ block, props }: { readonly block: Block; readonly props: CanvasProps }) {
  const { flow, context, problems, selected, onSelect, onLine, trace, detail } = props;
  const editing = props.editing !== undefined;
  // Pills in End rows read as on the block itself.
  const view = () => valueView(flow, context, block.id);
  // Read-only: "Run steps, then stop" with no steps yet draws no bracket (its tag says so).
  const failure =
    'onFailure' in block &&
    block.onFailure.mode === 'handle' &&
    (block.onFailure.blocks.length > 0 || editing) ? (
      <Bracket
        key="failure"
        label="If this fails"
        blocks={block.onFailure.blocks}
        at={{ parentId: block.id, lane: 'failure' }}
        props={props}
        after={<p className={styles.endRow}>The flow stops here</p>}
      />
    ) : null;
  const parts: ReactNode[] = [];
  if (block.type === 'if') {
    if (block.then.length > 0 || editing) {
      parts.push(
        <Bracket
          key="then"
          blocks={block.then}
          at={{ parentId: block.id, lane: 'then' }}
          props={props}
        />,
      );
    }
    if (block.else.length > 0 || editing) {
      parts.push(
        <Bracket
          key="else"
          label="Else"
          blocks={block.else}
          at={{ parentId: block.id, lane: 'else' }}
          props={props}
        />,
      );
    }
    const first = block.condition.items[0];
    parts.push(
      <p key="end" className={styles.endRow}>
        End of If
        {first !== undefined && 'op' in first && first.left.kind === 'value' ? (
          <>
            {' '}
            <Pills text={`{${first.left.expr}}`} view={view()} /> ...
          </>
        ) : first !== undefined ? (
          ' ...'
        ) : null}
      </p>,
    );
    if (failure) parts.push(failure);
  } else if (block.type === 'forEach' || block.type === 'repeat') {
    parts.push(
      <Bracket
        key="body"
        blocks={block.body}
        at={{ parentId: block.id, lane: 'body' }}
        props={props}
      />,
      <p key="end" className={styles.endRow}>
        {block.type === 'forEach' ? 'End of For each' : 'End of Repeat'}
        {block.type === 'forEach' && block.list.kind === 'value' ? (
          <>
            {' '}
            <Pills text={`{${block.list.expr}}`} view={view()} />
          </>
        ) : null}
      </p>,
    );
  } else if (failure) {
    parts.push(failure);
  }
  const checks =
    block.type === 'if' ? (
      <ConditionBlock
        condition={block.condition}
        flow={flow}
        context={context}
        blockId={block.id}
        target={block.id}
        editing={selected === block.id && props.onChange !== undefined}
        open={
          props.open?.target === block.id && props.open.key.startsWith('check:')
            ? props.open.key.slice('check:'.length)
            : undefined
        }
        onOpen={
          onLine === undefined
            ? undefined
            : (path) => {
                onLine(block.id, `check:${path}`);
              }
        }
        onClose={(by) => props.onClose?.(by)}
        onChange={(condition) => {
          props.onChange?.({
            ...flow,
            blocks: updateBlock(flow.blocks, block.id, (current) =>
              current.type === 'if' ? { ...current, condition } : current,
            ),
          });
        }}
      />
    ) : undefined;
  return (
    <>
      <BlockView
        block={block}
        checks={checks}
        flow={flow}
        context={context}
        problems={problems.filter((p) => p.blockId === block.id)}
        selected={selected === block.id}
        onSelect={onSelect}
        onLine={onLine}
        open={props.open}
        onClose={props.onClose}
        onChange={props.onChange}
        onRemove={props.onRemove}
        trace={trace === undefined ? undefined : traceState(trace.get(block.id))}
        detail={detail === undefined ? undefined : detail(block)}
      />
      {parts}
    </>
  );
}

/** Nested steps: indented behind a bracket line, with an optional label above them. */
function Bracket({
  label,
  blocks,
  at,
  props,
  after,
}: {
  readonly label?: string;
  readonly blocks: readonly Block[];
  readonly at: LaneRef;
  readonly props: CanvasProps;
  readonly after?: ReactNode;
}) {
  const slot = props.editing?.addSlot;
  // Read-only: an empty lane draws nothing (edit mode shows its Add step).
  if (blocks.length === 0 && slot === undefined && after === undefined) return null;
  return (
    <>
      {label === undefined ? null : <p className={styles.bracketLabel}>{label}</p>}
      <div className={styles.bracket}>
        {blocks.map((block) => (
          <BlockWithLanes key={block.id} block={block} props={props} />
        ))}
        {slot ? slot(at, blocks.length) : null}
        {after}
      </div>
    </>
  );
}
