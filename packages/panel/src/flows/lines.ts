import {
  childLanes,
  defaultExpr,
  paramType,
  rootsOf,
  variableType,
  walkBlocks,
  type Block,
  type Flow,
  type FlowContext,
  type FlowField,
  type FlowType,
  type Setting,
  type Trigger,
} from '@petalbot/flows';
import { CONTROL_LABELS } from './blocks.ts';
import { foldsAway } from './values.ts';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One line of a block: a setting, or what the block refers to (a variable, subflow, output). */
export type BlockLine =
  | {
      readonly kind: 'setting';
      readonly key: string;
      readonly label: string;
      readonly field: FlowField;
      readonly setting: Setting | undefined;
    }
  | {
      readonly kind: 'variable';
      readonly key: 'variable';
      readonly label: 'Variable';
      readonly variableId: string;
    }
  | {
      readonly kind: 'subflow';
      readonly key: 'subflow';
      readonly label: 'Subflow';
      readonly subflowId: string;
    }
  | {
      readonly kind: 'output';
      readonly key: 'output';
      readonly label: 'Output';
      readonly output: string;
    };

/** The fields of a block with their settings, in the order a block lists them. */
export function fieldsOf(
  block: Block,
  context: FlowContext,
  flow?: Flow,
): { key: string; field: FlowField; setting: Setting | undefined }[] {
  const entry = (key: string, field: FlowField, setting: Setting | undefined) => ({
    key,
    field,
    setting,
  });
  const plain = (key: string, type: FlowField['type'], label: string) => ({
    type,
    optional: false,
    label,
  });
  switch (block.type) {
    case 'step': {
      const step = context.catalog.steps.find(
        (s) => s.plugin === block.call.plugin && s.member === block.call.member,
      );
      if (!step) {
        return Object.entries(block.settings).map(([key, setting]) =>
          entry(key, plain(key, { kind: 'unsupported', why: 'unknown step' }, key), setting),
        );
      }
      return Object.entries(step.inputs).map(([key, field]) =>
        entry(key, field, block.settings[key]),
      );
    }
    case 'forEach':
      return [
        entry(
          'list',
          plain('list', { kind: 'list', of: { kind: 'unsupported', why: 'any' } }, 'List'),
          block.list,
        ),
      ];
    case 'repeat':
      return [
        entry(
          'times',
          plain('times', { kind: 'number', integer: true, min: 1, max: 100 }, 'Times'),
          block.times,
        ),
      ];
    case 'wait':
      return [
        entry(
          'seconds',
          plain('seconds', { kind: 'number', integer: false, min: 0, max: 3600 }, 'Seconds'),
          block.seconds,
        ),
      ];
    case 'fail':
      return [entry('reason', plain('reason', { kind: 'text' }, 'Reason'), block.reason)];
    case 'runSubflow': {
      const subflow = context.flows.find((f) => f.id === block.subflow);
      return (subflow?.inputs ?? []).map((param) =>
        entry(
          param.name,
          plain(param.name, paramType(param.type), param.label ?? param.name),
          block.inputs[param.name],
        ),
      );
    }
    case 'setVariable':
    case 'addVariable':
    case 'resetVariable': {
      const variable = context.variables.find((v) => v.id === block.variable);
      const fields: { key: string; field: FlowField; setting: Setting | undefined }[] = [];
      if (variable?.scope === 'viewer') {
        fields.push(entry('viewer', plain('viewer', { kind: 'viewer' }, 'Viewer'), block.viewer));
      }
      if (block.type === 'setVariable' && variable) {
        fields.push(
          entry('value', plain('value', variableType(variable.type), 'Value'), block.value),
        );
      }
      if (block.type === 'addVariable') {
        fields.push(
          entry(
            'amount',
            plain('amount', { kind: 'number', integer: false }, 'Amount'),
            block.amount,
          ),
        );
      }
      return fields;
    }
    case 'setOutput': {
      const output = flow?.outputs.find((param) => param.name === block.output);
      return [
        entry(
          'value',
          plain('value', output ? paramType(output.type) : { kind: 'text' }, 'Value'),
          block.value,
        ),
      ];
    }
    case 'if':
    case 'stop':
      return [];
  }
}

/** What a block refers to, shown before its settings. */
function referenceLine(block: Block): BlockLine | undefined {
  switch (block.type) {
    case 'setVariable':
    case 'addVariable':
    case 'resetVariable':
      return { kind: 'variable', key: 'variable', label: 'Variable', variableId: block.variable };
    case 'runSubflow':
      return { kind: 'subflow', key: 'subflow', label: 'Subflow', subflowId: block.subflow };
    case 'setOutput':
      return { kind: 'output', key: 'output', label: 'Output', output: block.output };
    default:
      return undefined;
  }
}

/**
 * What a block shows: the reference line (variable, subflow, output) first, then the settings
 * that aren't at their default. Hidden: the settings at their default (optional and unset, or on
 * their default binding), in field order.
 */
export function blockLines(
  block: Block,
  flow: Flow,
  context: FlowContext,
): { readonly shown: readonly BlockLine[]; readonly hidden: readonly BlockLine[] } {
  const shown: BlockLine[] = [];
  const hidden: BlockLine[] = [];
  const reference = referenceLine(block);
  if (reference !== undefined) shown.push(reference);
  for (const { key, field, setting } of fieldsOf(block, context, flow)) {
    const line: BlockLine = { kind: 'setting', key, label: field.label, field, setting };
    if (foldsAway(block, field, setting, flow, context)) hidden.push(line);
    else shown.push(line);
  }
  return { shown, hidden };
}

/** Tags for a failure rule other than "Stop the flow", and for retries. */
export function failureTags(block: Block): readonly string[] {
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
  return tags;
}

/** Names new blocks get that aren't their kind's label ("Fail" for Fail with reason). */
const DEFAULT_NAMES: Partial<Record<Block['type'], string>> = { fail: 'Fail' };

/** The kind's label when the block is renamed ("Add to variable"); undefined otherwise. */
export function kindHint(block: Block, context: FlowContext): string | undefined {
  let label: string;
  if (block.type === 'step') {
    const step = context.catalog.steps.find(
      (s) => s.plugin === block.call.plugin && s.member === block.call.member,
    );
    label = step?.label ?? `${block.call.plugin}.${block.call.member}`;
  } else {
    label = CONTROL_LABELS[block.type];
  }
  // A default name with a number ("Send chat message 2", "If 3") is not renamed either.
  const numbered = (name: string) => new RegExp(`^${escapeRegExp(name)}( \\d+)?$`).test(block.name);
  const fallback = DEFAULT_NAMES[block.type];
  return numbered(label) || (fallback !== undefined && numbered(fallback)) ? undefined : label;
}

/** The block with one setting changed (unset when `setting` is undefined). */
export function withSetting(block: Block, key: string, setting: Setting | undefined): Block {
  const change = (record: Readonly<Record<string, Setting>>): Record<string, Setting> =>
    Object.fromEntries([
      ...Object.entries(record).filter(([name]) => name !== key),
      ...(setting === undefined ? [] : [[key, setting] as const]),
    ]);
  switch (block.type) {
    case 'step':
      return { ...block, settings: change(block.settings) };
    case 'runSubflow':
      return { ...block, inputs: change(block.inputs) };
    case 'setVariable':
    case 'addVariable':
    case 'resetVariable':
      if (key === 'viewer') {
        if (setting !== undefined) return { ...block, viewer: setting };
        const next = { ...block };
        delete next.viewer;
        return next;
      }
      return setting === undefined ? block : { ...block, [key]: setting };
    default:
      return setting === undefined ? block : { ...block, [key]: setting };
  }
}

/** The block with setting `key` back at its default: unset, or the default binding. */
export function resetSetting(block: Block, key: string, flow: Flow, context: FlowContext): Block {
  const field = fieldsOf(block, context, flow).find((entry) => entry.key === key)?.field;
  if (field === undefined) return block;
  const bound = defaultExpr(field.type, rootsOf(flow, context));
  return withSetting(
    block,
    key,
    bound === undefined ? undefined : { kind: 'value', expr: bound, ifMissing: 'stop' },
  );
}

/** Whether the open field offers Reset: the line folds when at its default, and isn't now. */
export function canReset(block: Block, line: BlockLine, flow: Flow, context: FlowContext): boolean {
  if (line.kind !== 'setting' || block.type !== 'step' || line.field.type.kind === 'viewer') {
    return false;
  }
  if (foldsAway(block, line.field, line.setting, flow, context)) return false;
  const reset = resetSetting(block, line.key, flow, context);
  const setting = reset.type === 'step' ? reset.settings[line.key] : undefined;
  return foldsAway(reset, line.field, setting, flow, context);
}

/** Whether a setting has no value yet: unset, or an empty text. */
const isEmpty = (setting: Setting | undefined): boolean =>
  setting === undefined || (setting.kind === 'text' && setting.template === '');

/**
 * The line a new block opens with: the reference line when it has no value yet, else the first
 * shown required setting without a value; undefined: none.
 */
export function firstLine(block: Block, flow: Flow, context: FlowContext): string | undefined {
  const { shown } = blockLines(block, flow, context);
  for (const line of shown) {
    if (line.kind === 'variable' && line.variableId === '') return line.key;
    if (line.kind === 'subflow' && line.subflowId === '') return line.key;
    if (line.kind === 'output' && line.output === '') return line.key;
    if (line.kind === 'setting' && !line.field.optional && isEmpty(line.setting)) return line.key;
  }
  return undefined;
}

/** Steps nested in a block (Then, Else, body, failure steps), counted at every depth. */
export function nestedCount(block: Block): number {
  let count = 0;
  for (const lane of childLanes(block)) {
    walkBlocks(lane, () => {
      count += 1;
    });
  }
  return count;
}

/** One line of a trigger: a filter, a schedule's minutes, a variable trigger's variable. */
export interface TriggerLine {
  readonly key: string;
  readonly label: string;
  readonly value: unknown;
  readonly type?: FlowType;
}

/**
 * A trigger's lines: set filters, a schedule's minutes, a variable trigger's variable. Unset
 * filters are hidden; on/off options that are on are tags.
 */
export function triggerLines(
  trigger: Trigger,
  context: FlowContext,
): {
  readonly shown: readonly TriggerLine[];
  readonly hidden: readonly TriggerLine[];
  readonly tags: readonly string[];
} {
  switch (trigger.type) {
    case 'event': {
      const found = context.catalog.triggers.find((t) => t.id === trigger.event);
      const shown: TriggerLine[] = [];
      const hidden: TriggerLine[] = [];
      const keys = new Set([...Object.keys(found?.filter ?? {}), ...Object.keys(trigger.filter)]);
      for (const key of keys) {
        const field = found?.filter[key];
        const line: TriggerLine = {
          key,
          label: field?.label ?? key,
          value: trigger.filter[key],
          ...(field === undefined ? {} : { type: field.type }),
        };
        if (trigger.filter[key] === undefined) hidden.push(line);
        else shown.push(line);
      }
      return { shown, hidden, tags: [] };
    }
    case 'schedule':
      return {
        shown: [
          {
            key: 'everyMinutes',
            label: 'Every (minutes)',
            value: trigger.everyMinutes,
            type: { kind: 'number', integer: true, min: 1, max: 1440 },
          },
        ],
        hidden: [],
        tags: trigger.onlyWhileLive ? ['only while live'] : [],
      };
    case 'variable':
      return {
        shown: [{ key: 'variable', label: 'Variable', value: trigger.variable }],
        hidden: [],
        tags: [],
      };
    case 'manual':
      return { shown: [], hidden: [], tags: [] };
  }
}
