import {
  childLanes,
  defaultExpr,
  isCheck,
  mapBlocks,
  paramType,
  TRIGGER_ROOT,
  type Block,
  type CatalogStep,
  type Check,
  type Condition,
  type Flow,
  type FlowContext,
  type FlowType,
  type OnFailure,
  type Roots,
  type Setting,
  type StepBlock,
  type SubflowParam,
} from '@petalbot/flows';

/** Where a block sits: the flow's own lane, or a lane of the block `parentId`. */
export interface LaneRef {
  readonly parentId?: string;
  readonly lane: 'root' | 'then' | 'else' | 'body' | 'failure';
}

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A new block id (8 of `[a-z0-9]`, as the schema wants). */
export function newBlockId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => ID_CHARS[byte % ID_CHARS.length]).join('');
}

export function findBlock(blocks: readonly Block[], id: string): Block | undefined {
  for (const block of blocks) {
    if (block.id === id) return block;
    for (const lane of childLanes(block)) {
      const found = findBlock(lane, id);
      if (found) return found;
    }
  }
  return undefined;
}

export function updateBlock(
  blocks: readonly Block[],
  id: string,
  fn: (block: Block) => Block,
): Block[] {
  return mapBlocks(blocks, (block) => (block.id === id ? fn(block) : block));
}

function laneOf(block: Block, lane: LaneRef['lane']): readonly Block[] | undefined {
  if (lane === 'failure') {
    if (!('onFailure' in block)) return undefined;
    return block.onFailure.mode === 'handle' ? block.onFailure.blocks : [];
  }
  if (block.type === 'if' && (lane === 'then' || lane === 'else')) return block[lane];
  if ((block.type === 'forEach' || block.type === 'repeat') && lane === 'body') return block.body;
  return undefined;
}

function withLane(block: Block, lane: LaneRef['lane'], blocks: Block[]): Block {
  if (lane === 'failure' && 'onFailure' in block) {
    const onFailure: OnFailure = { mode: 'handle', blocks };
    return { ...block, onFailure };
  }
  if (block.type === 'if' && (lane === 'then' || lane === 'else')) {
    return { ...block, [lane]: blocks };
  }
  if ((block.type === 'forEach' || block.type === 'repeat') && lane === 'body') {
    return { ...block, body: blocks };
  }
  return block;
}

/** Changes one lane through `fn`; the flow's own lane when `at` has no parent. */
function changeLane(
  blocks: readonly Block[],
  at: LaneRef,
  fn: (lane: readonly Block[]) => Block[],
): Block[] {
  if (at.parentId === undefined) return fn(blocks);
  return updateBlock(blocks, at.parentId, (parent) => {
    const lane = laneOf(parent, at.lane);
    return lane === undefined ? parent : withLane(parent, at.lane, fn(lane));
  });
}

export function insertBlock(
  blocks: readonly Block[],
  at: LaneRef,
  block: Block,
  index?: number,
): Block[] {
  return changeLane(blocks, at, (lane) => {
    const next = [...lane];
    next.splice(index ?? next.length, 0, block);
    return next;
  });
}

export function removeBlock(blocks: readonly Block[], id: string): Block[] {
  const without = (lane: readonly Block[]): Block[] => lane.filter((block) => block.id !== id);
  return mapBlocks(without(blocks), (block) => {
    let next = block;
    for (const lane of ['then', 'else', 'body', 'failure'] as const) {
      const blocksOf = laneOf(next, lane);
      if (blocksOf?.some((b) => b.id === id)) next = withLane(next, lane, without(blocksOf));
    }
    return next;
  });
}

/**
 * Removes the trigger at `index` and keeps checks on `trigger.entry` pointing at the same
 * triggers: later numbers move down; a check naming the removed trigger loses its number,
 * so the editor asks for a new one instead of matching another trigger.
 */
export function removeTrigger(flow: Flow, index: number): Flow {
  const removed = index + 1;
  const condition = (c: Condition): Condition => ({
    ...c,
    items: c.items.map((item) => (isCheck(item) ? check(item) : condition(item))),
  });
  const check = (c: Check): Check => {
    if (c.left.kind !== 'value' || c.left.expr !== `${TRIGGER_ROOT}.entry`) return c;
    if (c.right?.kind !== 'fixed' || typeof c.right.value !== 'number') return c;
    const n = c.right.value;
    if (c.op === 'equals' && n === removed) {
      return { left: c.left, op: c.op, not: c.not };
    }
    // The checks that match the removed number keep it (atLeast 2 still means "from the old 3").
    const shifts =
      c.op === 'equals' || c.op === 'atLeast' || c.op === 'lessThan'
        ? n > removed
        : c.op === 'atMost' || c.op === 'greaterThan'
          ? n >= removed
          : false;
    return shifts ? { ...c, right: { kind: 'fixed', value: n - 1 } } : c;
  };
  return {
    ...flow,
    triggers: flow.triggers
      .filter((_, at) => at !== index)
      .map((trigger) =>
        'onlyWhen' in trigger && trigger.onlyWhen !== undefined
          ? { ...trigger, onlyWhen: condition(trigger.onlyWhen) }
          : trigger,
      ),
    blocks: mapBlocks(flow.blocks, (block) =>
      block.type === 'if' ? { ...block, condition: condition(block.condition) } : block,
    ),
  };
}

/** Where `id` sits: its lane and position. */
function locate(
  blocks: readonly Block[],
  id: string,
  at: LaneRef = { lane: 'root' },
): { at: LaneRef; index: number } | undefined {
  const index = blocks.findIndex((block) => block.id === id);
  if (index >= 0) return { at, index };
  for (const block of blocks) {
    for (const lane of ['then', 'else', 'body', 'failure'] as const) {
      const inner = laneOf(block, lane);
      if (inner === undefined) continue;
      const found = locate(inner, id, { parentId: block.id, lane });
      if (found) return found;
    }
  }
  return undefined;
}

/** Where `id` sits: its lane, its index there and the lane's blocks. */
export function placeOf(
  blocks: readonly Block[],
  id: string,
):
  | {
      readonly at: LaneRef;
      readonly index: number;
      readonly length: number;
      readonly lane: readonly Block[];
    }
  | undefined {
  const found = locate(blocks, id);
  if (found === undefined) return undefined;
  const parent = found.at.parentId === undefined ? undefined : findBlock(blocks, found.at.parentId);
  const lane = parent === undefined ? blocks : laneOf(parent, found.at.lane);
  return lane === undefined
    ? undefined
    : { at: found.at, index: found.index, length: lane.length, lane };
}

/** A lane's key for the DOM (`data-lane` on its Add step). */
export const laneKey = (at: LaneRef): string => `${at.parentId ?? 'root'}:${at.lane}`;

/** Moves a block one place up or down within its lane. */
export function moveBlock(blocks: readonly Block[], id: string, delta: -1 | 1): Block[] {
  const found = locate(blocks, id);
  if (found === undefined) return [...blocks];
  return changeLane(blocks, found.at, (lane) => {
    const target = found.index + delta;
    if (target < 0 || target >= lane.length) return [...lane];
    const next = [...lane];
    const [moved] = next.splice(found.index, 1);
    if (moved) next.splice(target, 0, moved);
    return next;
  });
}

/** The chain of blocks containing `id`, outermost first, and the lane path to it. */
function pathTo(
  blocks: readonly Block[],
  id: string,
): { lanes: (readonly Block[])[]; ancestors: Block[] } | undefined {
  if (blocks.some((block) => block.id === id)) return { lanes: [blocks], ancestors: [] };
  for (const block of blocks) {
    for (const lane of childLanes(block)) {
      const inner = pathTo(lane, id);
      if (inner) return { lanes: [blocks, ...inner.lanes], ancestors: [block, ...inner.ancestors] };
    }
  }
  return undefined;
}

/** Blocks that ran before `id` on its path: earlier siblings, also those of each ancestor. */
export function stepsBefore(blocks: readonly Block[], id: string): Block[] {
  const path = pathTo(blocks, id);
  if (path === undefined) return [];
  const before: Block[] = [];
  path.lanes.forEach((lane, depth) => {
    const stop = depth < path.ancestors.length ? path.ancestors[depth]?.id : id;
    for (const block of lane) {
      if (block.id === stop) break;
      before.push(block);
    }
  });
  return before;
}

/** For each and Repeat blocks whose body holds `id`, outermost first. */
export function enclosingLoops(blocks: readonly Block[], id: string): Block[] {
  const path = pathTo(blocks, id);
  if (path === undefined) return [];
  return path.ancestors.filter((block, depth) => {
    if (block.type !== 'forEach' && block.type !== 'repeat') return false;
    return path.lanes[depth + 1] === block.body;
  });
}

/** How many lanes deep `id` sits (0 for the flow's own lane). */
export function depthOf(blocks: readonly Block[], id: string): number {
  return pathTo(blocks, id)?.ancestors.length ?? 0;
}

/** A new step: required text inputs start empty, the rest are bound by `normalizeFlow`. */
export function newStep(step: CatalogStep): StepBlock {
  const settings: Record<string, Setting> = {};
  for (const [key, field] of Object.entries(step.inputs)) {
    if (!field.optional && field.type.kind === 'text' && field.type.choice === undefined) {
      settings[key] = { kind: 'text', template: '' };
    }
  }
  return {
    id: newBlockId(),
    name: step.label,
    type: 'step',
    call: { plugin: step.plugin, member: step.member, major: step.major },
    settings,
    onFailure: { mode: 'stop' },
  };
}

export type ControlType =
  | 'if'
  | 'forEach'
  | 'repeat'
  | 'wait'
  | 'stop'
  | 'fail'
  | 'runSubflow'
  | 'setOutput'
  | 'setVariable'
  | 'addVariable'
  | 'resetVariable';

export const CONTROL_LABELS: Readonly<Record<ControlType, string>> = {
  if: 'If',
  forEach: 'For each',
  repeat: 'Repeat',
  wait: 'Wait',
  stop: 'Stop the flow',
  fail: 'Fail with reason',
  runSubflow: 'Run subflow',
  setOutput: 'Set output',
  setVariable: 'Set variable',
  addVariable: 'Add to variable',
  resetVariable: 'Reset variable',
};

/**
 * The first value of a field of `type`: a number, yes/no or choice to change, an empty text, or
 * the default binding (viewers, connections) when the flow has one.
 */
export function initialSetting(type: FlowType, roots: Roots): Setting {
  switch (type.kind) {
    case 'number':
      return { kind: 'fixed', value: type.min ?? 0 };
    case 'yesno':
      return { kind: 'fixed', value: false };
    case 'text':
      return type.values?.[0] === undefined
        ? { kind: 'text', template: '' }
        : { kind: 'fixed', value: type.values[0] };
    default: {
      const bound = defaultExpr(type, roots);
      return bound === undefined
        ? { kind: 'text', template: '' }
        : { kind: 'value', expr: bound, ifMissing: 'stop' };
    }
  }
}

/** A new control block with settings that pass the checker where it can. */
export function newControl(
  type: ControlType,
  context: FlowContext,
  outputs: readonly SubflowParam[] = [],
  roots: Roots = { types: new Map(), optional: new Set() },
): Block {
  const base = { id: newBlockId(), name: CONTROL_LABELS[type] };
  const variable = context.variables[0];
  const stop: OnFailure = { mode: 'stop' };
  switch (type) {
    case 'if':
      return {
        ...base,
        type,
        condition: { match: 'all', not: false, items: [] },
        then: [],
        else: [],
        onFailure: stop,
      };
    case 'forEach':
      return { ...base, type, list: { kind: 'fixed', value: [] }, body: [] };
    case 'repeat':
      return { ...base, type, times: { kind: 'fixed', value: 3 }, body: [] };
    case 'wait':
      return { ...base, type, seconds: { kind: 'fixed', value: 5 } };
    case 'stop':
      return { ...base, type };
    case 'fail':
      return { ...base, name: 'Fail', type, reason: { kind: 'text', template: 'Not possible' } };
    case 'runSubflow': {
      const subflow = context.flows.find((f) => f.kind === 'subflow');
      return {
        ...base,
        name: subflow?.name ?? base.name,
        type,
        subflow: subflow?.id ?? '',
        inputs: {},
        onFailure: stop,
      };
    }
    case 'setOutput': {
      const output = outputs[0];
      return {
        ...base,
        type,
        output: output?.name ?? '',
        value: output
          ? initialSetting(paramType(output.type), roots)
          : { kind: 'text', template: '' },
      };
    }
    case 'setVariable':
      return {
        ...base,
        type,
        variable: variable?.id ?? '',
        value: { kind: 'fixed', value: variable?.default ?? 0 },
      };
    case 'addVariable':
      return { ...base, type, variable: variable?.id ?? '', amount: { kind: 'fixed', value: 1 } };
    case 'resetVariable':
      return { ...base, type, variable: variable?.id ?? '' };
  }
}
