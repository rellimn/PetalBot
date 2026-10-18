/**
 * Stored flows, subflows and variables (schema version 2), and the export file. Steps, variables
 * and subflows are referred to by id; templates keep step outputs as `steps.#<id>.<field>`.
 */
import { z } from 'zod';

const MEMBER_NAME = /^[a-zA-Z][a-zA-Z0-9]*$/;
/** ULIDs, as the core creates them. */
export const FlowId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
export const BlockId = z.string().regex(/^[a-z0-9]{4,12}$/);
const Name = z.string().trim().min(1).max(60);

export type Setting =
  | { readonly kind: 'fixed'; readonly value: unknown }
  | { readonly kind: 'value'; readonly expr: string; readonly ifMissing: 'stop' | 'empty' }
  | { readonly kind: 'text'; readonly template: string };

export const Setting: z.ZodType<Setting> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fixed'), value: z.unknown() }),
  z.object({
    kind: z.literal('value'),
    expr: z.string().min(1).max(500),
    ifMissing: z.enum(['stop', 'empty']).default('stop'),
  }),
  z.object({ kind: z.literal('text'), template: z.string().max(2000) }),
]);

export const OPERATORS = [
  'equals',
  'atLeast',
  'atMost',
  'greaterThan',
  'lessThan',
  'contains',
  'startsWith',
  'matches',
  'multipleOf',
  'isSet',
  'isTrue',
] as const;
export type Operator = (typeof OPERATORS)[number];

export interface Check {
  readonly left: Setting;
  readonly op: Operator;
  readonly right?: Setting;
  readonly not: boolean;
}
export interface Condition {
  readonly match: 'all' | 'any';
  readonly not: boolean;
  readonly items: readonly (Check | Condition)[];
}
export type OnFailure =
  | { readonly mode: 'stop' }
  | { readonly mode: 'continue' }
  | { readonly mode: 'handle'; readonly blocks: readonly Block[] };

interface BlockBase {
  readonly id: string;
  readonly name: string;
}
export interface StepCall {
  readonly plugin: string;
  readonly member: string;
  /** The contract major version the block was built against. */
  readonly major: number;
}
export type StepBlock = BlockBase & {
  readonly type: 'step';
  readonly call: StepCall;
  readonly settings: Readonly<Record<string, Setting>>;
  readonly onFailure: OnFailure;
  readonly retry?: { readonly times: number };
};
export type IfBlock = BlockBase & {
  readonly type: 'if';
  readonly condition: Condition;
  readonly then: readonly Block[];
  readonly else: readonly Block[];
  readonly onFailure: OnFailure;
};
export type ForEachBlock = BlockBase & {
  readonly type: 'forEach';
  readonly list: Setting;
  readonly body: readonly Block[];
};
export type RepeatBlock = BlockBase & {
  readonly type: 'repeat';
  readonly times: Setting;
  readonly body: readonly Block[];
};
export type WaitBlock = BlockBase & { readonly type: 'wait'; readonly seconds: Setting };
export type SetVariableBlock = BlockBase & {
  readonly type: 'setVariable';
  readonly variable: string;
  readonly viewer?: Setting;
  readonly value: Setting;
};
export type AddVariableBlock = BlockBase & {
  readonly type: 'addVariable';
  readonly variable: string;
  readonly viewer?: Setting;
  readonly amount: Setting;
};
export type ResetVariableBlock = BlockBase & {
  readonly type: 'resetVariable';
  readonly variable: string;
  readonly viewer?: Setting;
};
export type RunSubflowBlock = BlockBase & {
  readonly type: 'runSubflow';
  readonly subflow: string;
  readonly inputs: Readonly<Record<string, Setting>>;
  readonly onFailure: OnFailure;
};
export type SetOutputBlock = BlockBase & {
  readonly type: 'setOutput';
  readonly output: string;
  readonly value: Setting;
};
export type StopBlock = BlockBase & { readonly type: 'stop' };
export type FailBlock = BlockBase & { readonly type: 'fail'; readonly reason: Setting };
export type Block =
  | StepBlock
  | IfBlock
  | ForEachBlock
  | RepeatBlock
  | WaitBlock
  | SetVariableBlock
  | AddVariableBlock
  | ResetVariableBlock
  | RunSubflowBlock
  | SetOutputBlock
  | StopBlock
  | FailBlock;

const Blocks: z.ZodType<readonly Block[]> = z.lazy(() => z.array(Block));

export const OnFailure: z.ZodType<OnFailure> = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('stop') }),
  z.object({ mode: z.literal('continue') }),
  z.object({ mode: z.literal('handle'), blocks: Blocks }),
]);

const CheckSchema = z.object({
  left: Setting,
  op: z.enum(OPERATORS),
  right: Setting.optional(),
  not: z.boolean().default(false),
});
export const Condition: z.ZodType<Condition> = z.lazy(() =>
  z.object({
    match: z.enum(['all', 'any']),
    not: z.boolean().default(false),
    items: z.array(z.union([CheckSchema, Condition])).max(50),
  }),
) as z.ZodType<Condition>;

const base = { id: BlockId, name: Name };
const variableRef = { variable: FlowId, viewer: Setting.optional() };

export const Block: z.ZodType<Block> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({
      ...base,
      type: z.literal('step'),
      call: z.object({
        plugin: z.string().min(1),
        member: z.string().min(1),
        major: z.number().int().min(0),
      }),
      settings: z.record(z.string(), Setting),
      onFailure: OnFailure,
      retry: z.object({ times: z.number().int().min(1).max(5) }).optional(),
    }),
    z.object({
      ...base,
      type: z.literal('if'),
      condition: Condition,
      then: Blocks,
      else: Blocks,
      onFailure: OnFailure,
    }),
    z.object({ ...base, type: z.literal('forEach'), list: Setting, body: Blocks }),
    z.object({ ...base, type: z.literal('repeat'), times: Setting, body: Blocks }),
    z.object({ ...base, type: z.literal('wait'), seconds: Setting }),
    z.object({ ...base, type: z.literal('setVariable'), ...variableRef, value: Setting }),
    z.object({ ...base, type: z.literal('addVariable'), ...variableRef, amount: Setting }),
    z.object({ ...base, type: z.literal('resetVariable'), ...variableRef }),
    z.object({
      ...base,
      type: z.literal('runSubflow'),
      subflow: FlowId,
      inputs: z.record(z.string(), Setting),
      onFailure: OnFailure,
    }),
    z.object({
      ...base,
      type: z.literal('setOutput'),
      output: z.string().regex(MEMBER_NAME),
      value: Setting,
    }),
    z.object({ ...base, type: z.literal('stop') }),
    z.object({ ...base, type: z.literal('fail'), reason: Setting }),
  ]),
) as z.ZodType<Block>;

export const Trigger = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('event'),
    event: z.string().min(1),
    major: z.number().int().min(0),
    /** Fixed values of the trigger's filter fields; the run starts only when all match. */
    filter: z.record(z.string(), z.unknown()).default({}),
    /** Checks on the trigger's values and variables; no match starts no run. */
    onlyWhen: Condition.optional(),
  }),
  z.object({
    type: z.literal('schedule'),
    everyMinutes: z.number().int().min(1).max(1440),
    onlyWhileLive: z.boolean().default(false),
  }),
  z.object({ type: z.literal('manual') }),
  z.object({ type: z.literal('variable'), variable: FlowId, onlyWhen: Condition.optional() }),
]);
export type Trigger = z.output<typeof Trigger>;

export const PARAM_TYPES = ['text', 'number', 'yesno', 'viewer', 'connection'] as const;
export const SubflowParam = z.object({
  name: z.string().regex(MEMBER_NAME),
  type: z.enum(PARAM_TYPES),
  label: z.string().trim().min(1).max(60).optional(),
});
export type SubflowParam = z.output<typeof SubflowParam>;

export const MAX_TRIGGERS = 10;

export const Flow = z
  .object({
    schemaVersion: z.literal(2),
    id: FlowId,
    kind: z.enum(['flow', 'subflow']),
    name: z.string().trim().min(1).max(80),
    /** What starts a run: any one of these (none for subflows). */
    triggers: z.array(Trigger).max(MAX_TRIGGERS).default([]),
    inputs: z.array(SubflowParam).max(20).default([]),
    outputs: z.array(SubflowParam).max(20).default([]),
    oneAtATime: z.boolean().default(false),
    blocks: Blocks,
  })
  .superRefine((flow, ctx) => {
    if (flow.kind === 'flow' && flow.triggers.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['triggers'], message: 'A flow needs a trigger' });
    }
    if (flow.kind === 'subflow' && flow.triggers.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['triggers'],
        message: 'A subflow has inputs instead of triggers',
      });
    }
  });
export type Flow = z.output<typeof Flow>;

export const VariableType = z.enum(['number', 'text', 'yesno']);
export type VariableType = z.output<typeof VariableType>;
const JS_TYPE: Readonly<Record<VariableType, string>> = {
  number: 'number',
  text: 'string',
  yesno: 'boolean',
};
export const Variable = z
  .object({
    id: FlowId,
    name: z.string().regex(MEMBER_NAME).max(40),
    scope: z.enum(['global', 'viewer']),
    type: VariableType,
    default: z.union([z.number(), z.string().max(500), z.boolean()]),
    resetOnLive: z.boolean().default(false),
  })
  .refine((variable) => typeof variable.default === JS_TYPE[variable.type], {
    path: ['default'],
    message: 'The default must have the variable type',
  });
export type Variable = z.output<typeof Variable>;

export const ExportFile = z.object({
  format: z.literal('petalbot-flows'),
  version: z.literal(2),
  flows: z.array(Flow),
  variables: z.array(Variable),
});
export type ExportFile = z.output<typeof ExportFile>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A stored flow of an older schema version as the current version: version 1 had one optional
 * `trigger` instead of `triggers`. Anything else comes back unchanged.
 */
export function upgradeFlow(raw: unknown): unknown {
  if (!isRecord(raw) || raw.schemaVersion !== 1) return raw;
  const { trigger, ...rest } = raw;
  return { ...rest, schemaVersion: 2, triggers: trigger === undefined ? [] : [trigger] };
}

/** An export file of an older version (flows of schema version 1) as the current version. */
export function upgradeExportFile(raw: unknown): unknown {
  if (!isRecord(raw) || raw.version !== 1) return raw;
  return {
    ...raw,
    version: 2,
    flows: Array.isArray(raw.flows) ? raw.flows.map(upgradeFlow) : raw.flows,
  };
}

/** The lanes a block owns, in reading order. */
export function childLanes(block: Block): (readonly Block[])[] {
  const failure =
    'onFailure' in block && block.onFailure.mode === 'handle' ? [block.onFailure.blocks] : [];
  switch (block.type) {
    case 'if':
      return [block.then, block.else, ...failure];
    case 'forEach':
    case 'repeat':
      return [block.body];
    default:
      return failure;
  }
}

/** Visits every block, depth first in reading order. */
export function walkBlocks(blocks: readonly Block[], visit: (block: Block) => void): void {
  for (const block of blocks) {
    visit(block);
    for (const lane of childLanes(block)) walkBlocks(lane, visit);
  }
}

/** Rebuilds every block bottom-up through `map` (children first). */
export function mapBlocks(blocks: readonly Block[], map: (block: Block) => Block): Block[] {
  return blocks.map((block) => {
    const lanes = (b: Block): Block => {
      const onFailure =
        'onFailure' in b && b.onFailure.mode === 'handle'
          ? { onFailure: { mode: 'handle' as const, blocks: mapBlocks(b.onFailure.blocks, map) } }
          : {};
      switch (b.type) {
        case 'if':
          return { ...b, then: mapBlocks(b.then, map), else: mapBlocks(b.else, map), ...onFailure };
        case 'forEach':
        case 'repeat':
          return { ...b, body: mapBlocks(b.body, map) };
        default:
          return { ...b, ...onFailure };
      }
    };
    return map(lanes(block));
  });
}

/** Every setting of a block itself (not of nested blocks), keyed by a field path. */
export function settingsOf(block: Block): [string, Setting][] {
  switch (block.type) {
    case 'step':
      return Object.entries(block.settings);
    case 'if':
      return conditionSettings(block.condition, 'condition');
    case 'forEach':
      return [['list', block.list]];
    case 'repeat':
      return [['times', block.times]];
    case 'wait':
      return [['seconds', block.seconds]];
    case 'setVariable':
      return [
        ...(block.viewer ? [['viewer', block.viewer] as [string, Setting]] : []),
        ['value', block.value],
      ];
    case 'addVariable':
      return [
        ...(block.viewer ? [['viewer', block.viewer] as [string, Setting]] : []),
        ['amount', block.amount],
      ];
    case 'resetVariable':
      return block.viewer ? [['viewer', block.viewer]] : [];
    case 'runSubflow':
      return Object.entries(block.inputs);
    case 'setOutput':
      return [['value', block.value]];
    case 'fail':
      return [['reason', block.reason]];
    case 'stop':
      return [];
  }
}

export function isCheck(item: Check | Condition): item is Check {
  return 'op' in item;
}

function conditionSettings(condition: Condition, path: string): [string, Setting][] {
  return condition.items.flatMap((item, index): [string, Setting][] => {
    const at = `${path}.${String(index)}`;
    if (!isCheck(item)) return conditionSettings(item, at);
    return [
      [`${at}.left`, item.left],
      ...(item.right ? [[`${at}.right`, item.right] as [string, Setting]] : []),
    ];
  });
}

/** How a finished run went; `running` while it is in memory. */
export type RunStatus = 'done' | 'outcome' | 'error' | 'unfinished';
