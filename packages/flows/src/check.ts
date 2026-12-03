/**
 * Checks a flow against the catalog and normalizes it for storage: step and variable names in
 * expressions become ids, missing settings get their default bindings, duplicate step names get a
 * number. Shared by the server (on save) and the editor (as you type), so both report the same.
 */
import type { Catalog, CatalogStep, CatalogTrigger } from './catalog.ts';
import { chainType, FORMAT_TYPES, type FormatName } from './formats.ts';
import {
  isCheck,
  type Block,
  type Check,
  type Condition,
  type Flow,
  type Operator,
  type Setting,
  type SubflowParam,
  type Trigger,
  type Variable,
  type VariableType,
} from './schema.ts';
import {
  parseExpr,
  parseTemplate,
  printExpr,
  printTemplate,
  type Expr,
  type Literal,
  type PathExpr,
  type TemplateError,
} from './template.ts';
import {
  DIFFERS,
  assignable,
  fieldsOfType,
  humanize,
  mergeTypes,
  type FlowField,
  type FlowType,
} from './types.ts';

export interface FlowContext {
  readonly catalog: Catalog;
  /** Other flows (subflows are looked up here). */
  readonly flows: readonly Flow[];
  readonly variables: readonly Variable[];
  /**
   * The options of choice lists (choice RPC -> options), when known. Fixed arguments of choice
   * inputs are typed by label and stored by value; without the options they stay as typed.
   */
  readonly choices?: ReadonlyMap<string, readonly ChoiceOption[]>;
}

/** One option of a choice list. */
export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
}

/**
 * The choice RPCs the catalog's values take inputs from; with `used` (flows), only those of values
 * the flows name.
 */
export function choiceRpcs(catalog: Catalog, used?: readonly unknown[]): string[] {
  // Values are named in templates and expressions as `plugin.member`; a flow that never names
  // one doesn't need its lists (a cheap superset: the name anywhere in the flow counts).
  const text = used === undefined ? undefined : JSON.stringify(used);
  const rpcs = new Set<string>();
  for (const value of catalog.values) {
    if (text !== undefined && !text.includes(`${value.plugin}.${value.member}`)) continue;
    for (const input of Object.values(value.inputs)) {
      if (input.type.kind === 'text' && input.type.choice !== undefined)
        rpcs.add(input.type.choice);
    }
  }
  return [...rpcs].toSorted();
}

/**
 * A choice argument as stored: the option whose value equals `text`, else whose label equals it
 * ignoring case. `undefined`: no option matches.
 */
export function choiceValue(options: readonly ChoiceOption[], text: string): string | undefined {
  if (options.some((option) => option.value === text)) return text;
  const lower = text.toLowerCase();
  return options.find((option) => option.label.toLowerCase() === lower)?.value;
}

export interface Problem {
  readonly blockId?: string;
  readonly field?: string;
  readonly message: string;
  readonly severity: 'error' | 'warning';
}

/** Values every flow of a trigger kind has at its root. */
export interface Roots {
  readonly types: ReadonlyMap<string, FlowType>;
  /** Roots only some of the flow's triggers give: they may be missing in a run. */
  readonly optional: ReadonlySet<string>;
  /** The trigger's own root (`raid`) and payload type, for object defaults. */
  readonly payload?: { readonly root: string; readonly type: FlowType };
}

/** The root that tells which trigger started a run: `trigger.event`, `trigger.entry`. */
export const TRIGGER_ROOT = 'trigger';

/** What `trigger.event` says for a trigger: the event name, or `schedule`, `manual`, `variable`. */
export function triggerEventId(trigger: Trigger): string {
  return trigger.type === 'event' ? trigger.event : trigger.type;
}

/** The block id of problems in trigger checks (they belong to no block). */
const ON_TRIGGER = '';
const ONLY_WHEN_VALUES = "Only when can use the trigger's values and variables";

const TEXT: FlowType = { kind: 'text' };
const NUMBER: FlowType = { kind: 'number', integer: false };
const TIME: FlowType = { kind: 'time' };
const YESNO: FlowType = { kind: 'yesno' };

export function variableType(type: VariableType): FlowType {
  return type === 'number' ? NUMBER : type === 'text' ? TEXT : YESNO;
}

export function paramType(type: SubflowParam['type']): FlowType {
  switch (type) {
    case 'text':
      return TEXT;
    case 'number':
      return NUMBER;
    case 'yesno':
      return YESNO;
    case 'viewer':
      return { kind: 'viewer' };
    case 'connection':
      return { kind: 'connection' };
  }
}

export function paramField(param: SubflowParam): FlowField {
  return {
    type: paramType(param.type),
    optional: false,
    label: param.label ?? humanize(param.name),
  };
}

/** The payload's `user` as a viewer type, with its extra fields. */
export function userType(payload: FlowType): FlowType {
  const user = fieldsOfType(payload).user?.type;
  return user?.kind === 'viewer' ? user : { kind: 'viewer' };
}

const NONE: ReadonlySet<string> = new Set();

/** The values one trigger gives a run (without the `trigger` root). */
/**
 * A trigger's payload type with its typed fields filled in: `at` gets the fields of the value its
 * filter fixes for `by`, or none when the filter doesn't fix a known one.
 */
function typedPayload(
  trigger: CatalogTrigger,
  filter: Readonly<Record<string, unknown>>,
): FlowType {
  const fields =
    trigger.fields ?? (trigger.fieldsFrom ? { ...trigger.fieldsFrom, values: {} } : undefined);
  if (fields === undefined || trigger.payload.kind !== 'object') return trigger.payload;
  const chosen = filter[fields.by];
  const typed = typeof chosen === 'string' ? fields.values[chosen] : undefined;
  const at = trigger.payload.fields[fields.at];
  if (at === undefined) return trigger.payload;
  return {
    kind: 'object',
    fields: {
      ...trigger.payload.fields,
      [fields.at]: { ...at, type: { kind: 'object', fields: typed ?? {} } },
    },
  };
}

export function rootsOfTrigger(trigger: Trigger, context: FlowContext): Roots {
  const types = new Map<string, FlowType>();
  if (trigger.type === 'event') {
    const found = context.catalog.triggers.find((t) => t.id === trigger.event);
    if (found === undefined) return { types, optional: NONE };
    const payload = typedPayload(found, trigger.filter);
    if (found.hasUser) types.set('user', userType(payload));
    if (found.hasConnection) types.set('connection', { kind: 'connection' });
    types.set(found.root, payload);
    return { types, optional: NONE, payload: { root: found.root, type: payload } };
  }
  if (trigger.type === 'variable') {
    const variable = context.variables.find((v) => v.id === trigger.variable);
    if (variable === undefined) return { types, optional: NONE };
    const type = variableType(variable.type);
    if (variable.scope === 'viewer') types.set('user', { kind: 'viewer' });
    const change: FlowType = {
      kind: 'object',
      fields: {
        value: { type, optional: false, label: 'Value' },
        previous: { type, optional: false, label: 'Previous value' },
      },
    };
    types.set('change', change);
  }
  return { types, optional: NONE };
}

/**
 * The roots of a flow: the values of its triggers merged (a value only some give may be missing),
 * plus `trigger`; or a subflow's inputs.
 */
export function rootsOf(flow: Flow, context: FlowContext): Roots {
  const types = new Map<string, FlowType>();
  if (flow.kind === 'subflow') {
    for (const param of flow.inputs) types.set(param.name, paramType(param.type));
    return { types, optional: NONE };
  }
  const each = flow.triggers.map((trigger) => rootsOfTrigger(trigger, context));
  const names = [...new Set(each.flatMap((roots) => [...roots.types.keys()]))];
  const optional = new Set<string>();
  for (const name of names) {
    const given = each.flatMap((roots) => {
      const type = roots.types.get(name);
      return type === undefined ? [] : [type];
    });
    types.set(name, mergeTypes(given));
    if (given.length < each.length) optional.add(name);
  }
  const events = [...new Set(flow.triggers.map(triggerEventId))];
  types.set(TRIGGER_ROOT, {
    kind: 'object',
    fields: {
      event: { type: { kind: 'text', values: events }, optional: false, label: 'Event' },
      entry: {
        type: { kind: 'number', integer: true, min: 1, max: Math.max(1, flow.triggers.length) },
        optional: false,
        label: 'Entry',
      },
    },
  });
  const payloads = each.map((roots) => roots.payload);
  const first = payloads[0];
  const samePayload =
    first !== undefined && payloads.every((payload) => payload?.root === first.root);
  return {
    types,
    optional,
    ...(samePayload
      ? { payload: { root: first.root, type: types.get(first.root) ?? first.type } }
      : {}),
  };
}

/**
 * The expression an unset input of `type` is bound to by default: viewers to `user`, connections
 * and targets to `connection`, objects to the trigger's payload when it fits.
 */
export function defaultExpr(type: FlowType, roots: Roots): string | undefined {
  if (type.kind === 'viewer') return roots.types.has('user') ? 'user' : undefined;
  if (type.kind === 'connection' || type.kind === 'target') {
    return roots.types.has('connection') ? 'connection' : undefined;
  }
  if (type.kind === 'object' && roots.payload && assignable(roots.payload.type, type)) {
    return roots.payload.root;
  }
  return undefined;
}

const KIND_NAMES: Readonly<Record<FlowType['kind'], [plain: string, article: string]>> = {
  text: ['text', 'text'],
  number: ['numbers', 'a number'],
  yesno: ['yes/no', 'yes or no'],
  viewer: ['viewers', 'a viewer'],
  connection: ['connections', 'a connection'],
  target: ['channels', 'a channel'],
  time: ['times', 'a time'],
  list: ['lists', 'a list'],
  object: ['objects', 'an object'],
  unsupported: ['unsupported values', 'an unsupported value'],
};

const OPERATOR_LABELS: Readonly<Record<Operator, string>> = {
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

/** Which operators apply to which kind of value. */
export const OPERATORS_BY_KIND: Readonly<Partial<Record<FlowType['kind'], readonly Operator[]>>> = {
  number: ['equals', 'atLeast', 'atMost', 'greaterThan', 'lessThan', 'multipleOf', 'isSet'],
  text: ['equals', 'contains', 'startsWith', 'matches', 'isSet'],
  yesno: ['isTrue', 'isSet'],
  viewer: ['equals', 'isSet'],
  connection: ['equals', 'isSet'],
  list: ['contains', 'isSet'],
  object: ['isSet'],
  // Times are milliseconds: "is before" and "is after" in the editor.
  time: ['lessThan', 'greaterThan', 'isSet'],
};

export const MAX_PATTERN_LENGTH = 200;

type Typed =
  | { readonly ok: true; readonly type: FlowType; readonly mayBeMissing: boolean }
  | { readonly ok: false; readonly message: string };

/**
 * A format whose input doesn't fit: what it needs and what it gets (or which format before it in
 * the chain already turned the value into text).
 */
function formatMisfit(
  misfit: { readonly at: number; readonly format: FormatName; readonly got: FlowType },
  formats: readonly { readonly name: FormatName }[],
): Typed {
  const needs = FORMAT_TYPES[misfit.format].takes.map((kind) => KIND_NAMES[kind][1]).join(' or ');
  const before = misfit.at > 0 ? formats[misfit.at - 1]?.name : undefined;
  const got = KIND_NAMES[misfit.got.kind][1];
  const why = before === undefined ? `gets ${got}` : `"${before}" already made it ${got}`;
  return { ok: false, message: `Format "${misfit.format}" needs ${needs}, but ${why}` };
}

interface Env {
  readonly roots: Roots;
  /** Outputs of steps that certainly ran before this point, by block id. */
  readonly steps: ReadonlyMap<string, Readonly<Record<string, FlowField>>>;
}

class Checker {
  readonly problems: Problem[] = [];
  readonly #context: FlowContext;
  readonly #flow: Flow;
  /** Step name -> id (first block with that name), and id -> name. */
  readonly #ids = new Map<string, string>();
  readonly #names = new Map<string, string>();
  /** Checking an "Only when": plugin values and steps can't be read there. */
  #onlyWhen = false;

  constructor(flow: Flow, context: FlowContext) {
    this.#flow = flow;
    this.#context = context;
  }

  run(): Flow {
    const blocks = this.#dedupe(this.#flow.blocks, new Map());
    const roots = rootsOf(this.#flow, this.#context);
    const triggers = this.#checkTriggers();
    for (const name of roots.types.keys()) {
      if (this.#context.catalog.plugins.some((p) => p.id === name)) {
        this.#problem({
          message: `"${name}" hides the values of plugin ${name}`,
          severity: 'warning',
        });
      }
    }
    return { ...this.#flow, triggers, blocks: this.#lane(blocks, { roots, steps: new Map() }) };
  }

  #problem(problem: Omit<Problem, 'severity'> & { severity?: Problem['severity'] }): void {
    // Checks of triggers belong to no block (ON_TRIGGER).
    const { blockId, ...rest } = problem;
    this.problems.push({
      severity: 'error',
      ...rest,
      ...(blockId === undefined || blockId === ON_TRIGGER ? {} : { blockId }),
    });
  }

  /** Renames duplicate names (`Add`, `Add 2`, ...) and records names and ids. */
  #dedupe(blocks: readonly Block[], seen: Map<string, number>): Block[] {
    return blocks.map((block) => {
      if (!this.#ids.has(block.name)) this.#ids.set(block.name, block.id);
      const count = (seen.get(block.name) ?? 0) + 1;
      seen.set(block.name, count);
      const name = count === 1 ? block.name : `${block.name} ${String(count)}`;
      this.#names.set(block.id, name);
      const renamed = { ...block, name } as Block;
      return this.#withLanes(renamed, (lane) => this.#dedupe(lane, seen));
    });
  }

  #withLanes(block: Block, map: (lane: readonly Block[]) => Block[]): Block {
    const onFailure =
      'onFailure' in block && block.onFailure.mode === 'handle'
        ? { onFailure: { mode: 'handle' as const, blocks: map(block.onFailure.blocks) } }
        : {};
    switch (block.type) {
      case 'if':
        return { ...block, then: map(block.then), else: map(block.else), ...onFailure };
      case 'forEach':
      case 'repeat':
        return { ...block, body: map(block.body) };
      default:
        return { ...block, ...onFailure };
    }
  }

  #checkTriggers(): Trigger[] {
    return this.#flow.triggers.map((trigger, index) => {
      const at = `triggers.${String(index)}`;
      if (trigger.type === 'event') {
        const found = this.#context.catalog.triggers.find((t) => t.id === trigger.event);
        if (found === undefined) {
          this.#problem({ field: at, message: `Trigger ${trigger.event} is not offered to flows` });
          return trigger;
        }
        if (found.major !== trigger.major) {
          this.#problem({
            field: at,
            message: `${found.label} was built for ${found.plugin} ${String(trigger.major)}.x; it is ${String(found.major)}.x now`,
          });
        }
        this.#checkFilter(found, trigger.filter, at);
      } else if (trigger.type === 'variable') {
        if (!this.#context.variables.some((v) => v.id === trigger.variable)) {
          this.#problem({ field: at, message: 'The variable does not exist' });
        }
      }
      if (trigger.type !== 'event' && trigger.type !== 'variable') return trigger;
      if (trigger.onlyWhen === undefined) return trigger;
      // Checked before a run exists: the trigger's own values and variables, nothing else.
      const env: Env = { roots: rootsOfTrigger(trigger, this.#context), steps: new Map() };
      this.#onlyWhen = true;
      const onlyWhen = this.#condition(ON_TRIGGER, trigger.onlyWhen, env, `${at}.onlyWhen`);
      this.#onlyWhen = false;
      return { ...trigger, onlyWhen };
    });
  }

  #checkFilter(
    trigger: CatalogTrigger,
    filter: Readonly<Record<string, unknown>>,
    at: string,
  ): void {
    for (const [key, fixed] of Object.entries(filter)) {
      const field = Object.hasOwn(trigger.filter, key) ? trigger.filter[key] : undefined;
      const path = `${at}.filter.${key}`;
      if (field === undefined) {
        this.#problem({ field: path, message: `${trigger.label} can not be filtered by ${key}` });
        continue;
      }
      const message = fixedProblem(fixed, field.type);
      if (message !== undefined) this.#problem({ field: path, message });
    }
  }

  /** Checks a lane in order; steps add their outputs for the blocks after them. */
  #lane(blocks: readonly Block[], env: Env): Block[] {
    const steps = new Map(env.steps);
    const out: Block[] = [];
    for (const block of blocks) {
      const here: Env = { roots: env.roots, steps };
      out.push(this.#block(block, here));
      const outputs = this.#outputsOf(block);
      if (outputs !== undefined) steps.set(block.id, outputs);
    }
    return out;
  }

  #failurePath(block: Block, env: Env): object {
    if (!('onFailure' in block) || block.onFailure.mode !== 'handle') return {};
    return { onFailure: { mode: 'handle', blocks: this.#lane(block.onFailure.blocks, env) } };
  }

  #outputsOf(block: Block): Readonly<Record<string, FlowField>> | undefined {
    if (block.type === 'step') return this.#catalogStep(block)?.outputs;
    if (block.type === 'runSubflow') {
      const subflow = this.#subflow(block.subflow);
      return (
        subflow &&
        Object.fromEntries(subflow.outputs.map((param) => [param.name, paramField(param)]))
      );
    }
    return undefined;
  }

  #catalogStep(block: Extract<Block, { type: 'step' }>): CatalogStep | undefined {
    return this.#context.catalog.steps.find(
      (s) => s.plugin === block.call.plugin && s.member === block.call.member,
    );
  }

  #subflow(id: string): Flow | undefined {
    return this.#context.flows.find((f) => f.id === id && f.kind === 'subflow');
  }

  #variable(id: string): Variable | undefined {
    return this.#context.variables.find((v) => v.id === id);
  }

  #block(block: Block, env: Env): Block {
    switch (block.type) {
      case 'step': {
        const found = this.#catalogStep(block);
        if (found === undefined) {
          this.#problem({
            blockId: block.id,
            message: `${block.call.plugin}.${block.call.member} is not offered to flows`,
          });
          return { ...block, ...this.#failurePath(block, env) };
        }
        if (found.major !== block.call.major) {
          this.#problem({
            blockId: block.id,
            message: `${block.name} was built for ${found.plugin} ${String(block.call.major)}.x; it is ${String(found.major)}.x now`,
          });
        }
        if (block.retry !== undefined && !found.retryable) {
          this.#problem({ blockId: block.id, message: `${block.name} can not be retried` });
        }
        const settings = this.#settings(block.id, found.inputs, block.settings, env);
        return { ...block, settings, ...this.#failurePath(block, env) };
      }
      case 'if':
        return {
          ...block,
          condition: this.#condition(block.id, block.condition, env, 'condition'),
          then: this.#lane(block.then, env),
          else: this.#lane(block.else, env),
          ...this.#failurePath(block, env),
        };
      case 'forEach': {
        const list = this.#setting(block.id, 'list', block.list, undefined, env);
        const item = list.type?.kind === 'list' ? list.type.of : undefined;
        if (list.type !== undefined && item === undefined) {
          this.#problem({
            blockId: block.id,
            field: 'list',
            message: `Expected a list, got ${KIND_NAMES[list.type.kind][1]}`,
          });
        }
        const loop: Readonly<Record<string, FlowField>> = {
          item: {
            type: item ?? { kind: 'unsupported', why: 'not a list' },
            optional: false,
            label: 'Item',
          },
          index: {
            type: { kind: 'number', integer: true, min: 0 },
            optional: false,
            label: 'Index',
          },
        };
        return {
          ...block,
          list: list.setting,
          body: this.#lane(block.body, withStep(env, block.id, loop)),
        };
      }
      case 'repeat': {
        const times = this.#setting(
          block.id,
          'times',
          block.times,
          field({ kind: 'number', integer: true, min: 1, max: 100 }, 'Times'),
          env,
        );
        const loop = {
          index: {
            type: { kind: 'number', integer: true, min: 0 },
            optional: false,
            label: 'Index',
          },
        } as const;
        return {
          ...block,
          times: times.setting,
          body: this.#lane(block.body, withStep(env, block.id, loop)),
        };
      }
      case 'wait':
        return {
          ...block,
          seconds: this.#setting(
            block.id,
            'seconds',
            block.seconds,
            field({ kind: 'number', integer: false, min: 0, max: 3600 }, 'Seconds'),
            env,
          ).setting,
        };
      case 'setVariable':
      case 'addVariable':
      case 'resetVariable':
        return this.#variableBlock(block, env);
      case 'runSubflow': {
        const subflow = this.#subflow(block.subflow);
        if (subflow === undefined) {
          this.#problem({ blockId: block.id, message: 'The subflow does not exist' });
          return { ...block, ...this.#failurePath(block, env) };
        }
        const inputs = Object.fromEntries(
          subflow.inputs.map((param) => [param.name, paramField(param)]),
        );
        return {
          ...block,
          inputs: this.#settings(block.id, inputs, block.inputs, env),
          ...this.#failurePath(block, env),
        };
      }
      case 'setOutput': {
        if (this.#flow.kind !== 'subflow') {
          this.#problem({ blockId: block.id, message: 'Only subflows have outputs' });
          return block;
        }
        const output = this.#flow.outputs.find((param) => param.name === block.output);
        if (output === undefined) {
          this.#problem({
            blockId: block.id,
            field: 'output',
            message: `Unknown output "${block.output}"`,
          });
          return block;
        }
        return {
          ...block,
          value: this.#setting(block.id, 'value', block.value, paramField(output), env).setting,
        };
      }
      case 'fail':
        return {
          ...block,
          reason: this.#setting(block.id, 'reason', block.reason, field(TEXT, 'Reason'), env)
            .setting,
        };
      case 'stop':
        return block;
    }
  }

  #variableBlock(
    block: Extract<Block, { type: 'setVariable' | 'addVariable' | 'resetVariable' }>,
    env: Env,
  ): Block {
    const variable = this.#variable(block.variable);
    if (variable === undefined) {
      this.#problem({ blockId: block.id, message: 'The variable does not exist' });
      return block;
    }
    let viewer = block.viewer;
    if (variable.scope === 'viewer') {
      const viewerField = field({ kind: 'viewer' }, 'Viewer');
      if (viewer === undefined) {
        const bound = defaultExpr(viewerField.type, env.roots);
        if (bound === undefined)
          this.#problem({ blockId: block.id, field: 'viewer', message: 'Viewer needs a value' });
        else viewer = { kind: 'value', expr: bound, ifMissing: 'stop' };
      } else {
        viewer = this.#setting(block.id, 'viewer', viewer, viewerField, env).setting;
      }
    } else if (viewer !== undefined) {
      this.#problem({
        blockId: block.id,
        field: 'viewer',
        message: `${variable.name} is not per viewer`,
      });
    }
    const withViewer = viewer === undefined ? {} : { viewer };
    const type = variableType(variable.type);
    if (block.type === 'setVariable') {
      return {
        ...block,
        ...withViewer,
        value: this.#setting(block.id, 'value', block.value, field(type, 'Value'), env).setting,
      };
    }
    if (block.type === 'addVariable') {
      if (variable.type !== 'number') {
        this.#problem({
          blockId: block.id,
          message: `Only numbers can be added to; ${variable.name} is ${variable.type}`,
        });
      }
      return {
        ...block,
        ...withViewer,
        amount: this.#setting(block.id, 'amount', block.amount, field(NUMBER, 'Amount'), env)
          .setting,
      };
    }
    return { ...block, ...withViewer };
  }

  /** Checks settings against their fields, filling default bindings for unset ones. */
  #settings(
    blockId: string,
    fields: Readonly<Record<string, FlowField>>,
    settings: Readonly<Record<string, Setting>>,
    env: Env,
  ): Record<string, Setting> {
    const out: Record<string, Setting> = {};
    for (const key of Object.keys(settings)) {
      if (!Object.hasOwn(fields, key))
        this.#problem({ blockId, field: key, message: `Unknown setting "${key}"` });
    }
    for (const [key, fieldDef] of Object.entries(fields)) {
      const setting = Object.hasOwn(settings, key) ? settings[key] : undefined;
      if (setting !== undefined) {
        out[key] = this.#setting(blockId, key, setting, fieldDef, env).setting;
        continue;
      }
      const bound = defaultExpr(fieldDef.type, env.roots);
      if (bound !== undefined) out[key] = { kind: 'value', expr: bound, ifMissing: 'stop' };
      else if (!fieldDef.optional)
        this.#problem({ blockId, field: key, message: `${fieldDef.label} needs a value` });
    }
    return out;
  }

  /** Checks one setting; `expected` undefined means any type (the caller checks it). */
  #setting(
    blockId: string,
    key: string,
    setting: Setting,
    expected: FlowField | undefined,
    env: Env,
  ): { setting: Setting; type?: FlowType } {
    const report = (message: string) => {
      this.#problem({ blockId, field: key, message });
    };
    switch (setting.kind) {
      case 'fixed': {
        const message =
          expected === undefined ? undefined : fixedProblem(setting.value, expected.type);
        if (message !== undefined) report(message);
        return { setting, type: expected?.type ?? typeOfFixed(setting.value) };
      }
      case 'value': {
        const parsed = parseExpr(setting.expr);
        if (!parsed.ok) {
          reportParse(parsed.errors, report);
          return { setting };
        }
        const before = this.problems.length;
        const expr = this.#rewrite(parsed.expr, blockId, key);
        const next = { ...setting, expr: printExpr(expr) };
        // A name that didn't resolve is reported once, by the rewrite.
        if (this.problems.length > before) return { setting: next };
        const typed = this.#type(expr, env);
        if (!typed.ok) {
          report(typed.message);
          return { setting: next };
        }
        if (expected !== undefined && !assignable(typed.type, expected.type)) {
          report(
            `Expected ${KIND_NAMES[expected.type.kind][1]}, got ${KIND_NAMES[typed.type.kind][1]}`,
          );
        }
        return { setting: next, type: typed.type };
      }
      case 'text': {
        const parsed = parseTemplate(setting.template);
        if (!parsed.ok) {
          reportParse(parsed.errors, report);
          return { setting };
        }
        const parts = parsed.template.parts.map((part) => {
          if (typeof part === 'string') return part;
          const before = this.problems.length;
          const expr = this.#rewrite(part, blockId, key);
          if (this.problems.length > before) return expr;
          const typed = this.#type(expr, env);
          if (!typed.ok) report(typed.message);
          return expr;
        });
        if (expected !== undefined && !assignable(TEXT, expected.type)) {
          report(`Expected ${KIND_NAMES[expected.type.kind][1]}, got text`);
        }
        return { setting: { kind: 'text', template: printTemplate({ parts }) }, type: TEXT };
      }
    }
  }

  #condition(blockId: string, condition: Condition, env: Env, path: string): Condition {
    return {
      ...condition,
      items: condition.items.map((item, index) => {
        const at = `${path}.${String(index)}`;
        return isCheck(item)
          ? this.#check(blockId, item, env, at)
          : this.#condition(blockId, item, env, at);
      }),
    };
  }

  #check(blockId: string, check: Check, env: Env, path: string): Check {
    const left = this.#setting(blockId, `${path}.left`, check.left, undefined, env);
    const kind = left.type?.kind;
    const report = (message: string, at = path) => {
      this.#problem({ blockId, field: at, message });
    };
    if (kind !== undefined && !(OPERATORS_BY_KIND[kind] ?? []).includes(check.op)) {
      report(`"${OPERATOR_LABELS[check.op]}" does not apply to ${KIND_NAMES[kind][0]}`);
      return check;
    }
    if (check.op === 'isSet' || check.op === 'isTrue') {
      return { ...check, left: left.setting };
    }
    if (check.right === undefined) {
      report(`"${OPERATOR_LABELS[check.op]}" needs a value to compare with`);
      return { ...check, left: left.setting };
    }
    const rightType: FlowType | undefined =
      check.op === 'contains' && left.type?.kind === 'list'
        ? left.type.of
        : check.op === 'contains' || check.op === 'startsWith' || check.op === 'matches'
          ? TEXT
          : left.type;
    const right = this.#setting(
      blockId,
      `${path}.right`,
      check.right,
      rightType === undefined ? undefined : field(loosen(rightType), 'Value'),
      env,
    );
    if (check.op === 'matches' && check.right.kind !== 'fixed') {
      // A pattern from a value could come from a viewer, and some patterns take forever.
      report('Type the pattern in; it can not come from a value', `${path}.right`);
    }
    if (
      check.op === 'matches' &&
      check.right.kind === 'fixed' &&
      typeof check.right.value === 'string'
    ) {
      const pattern = check.right.value;
      if (pattern.length > MAX_PATTERN_LENGTH)
        report(`Patterns are at most ${String(MAX_PATTERN_LENGTH)} characters`, `${path}.right`);
      else {
        try {
          new RegExp(pattern, 'i');
        } catch (error) {
          report(
            `Invalid pattern: ${error instanceof Error ? error.message : String(error)}`,
            `${path}.right`,
          );
        }
      }
    }
    return { ...check, left: left.setting, right: right.setting };
  }

  /** Resolves `steps.<name>` and `vars.<name>` to ids, also in arguments. */
  #rewrite<E extends Expr>(expr: E, blockId: string, key: string): E {
    if (expr.kind !== 'path') return expr;
    const args = Object.fromEntries(
      Object.entries(expr.args).map(([name, arg]) => [
        name,
        arg.kind === 'path' ? this.#rewrite(arg, blockId, key) : arg,
      ]),
    );
    const [root, second, ...rest] = expr.path;
    let path = expr.path;
    if (root === 'steps' && second !== undefined && !second.startsWith('#')) {
      const id = this.#ids.get(second);
      if (id === undefined)
        this.#problem({ blockId, field: key, message: `Unknown step "${second}"` });
      else path = ['steps', `#${id}`, ...rest];
    } else if (root === 'vars' && second !== undefined && !second.startsWith('#')) {
      const variable = this.#context.variables.find((v) => v.name === second);
      if (variable === undefined)
        this.#problem({ blockId, field: key, message: `Unknown variable "${second}"` });
      else path = ['vars', `#${variable.id}`, ...rest];
    }
    return { ...expr, path, args: this.#choiceArgs(path, args, blockId, key) };
  }

  /** Fixed arguments of choice inputs, typed by label, stored by value. */
  #choiceArgs<A extends Readonly<Record<string, PathExpr | Literal>>>(
    path: readonly string[],
    args: A,
    blockId: string,
    key: string,
  ): A {
    const [root, second] = path;
    const value = this.#context.catalog.values.find(
      (v) => v.plugin === root && v.member === second,
    );
    const choices = this.#context.choices;
    if (value === undefined || choices === undefined) return args;
    const next: Record<string, PathExpr | Literal> = { ...args };
    for (const [name, arg] of Object.entries(args)) {
      const input = Object.hasOwn(value.inputs, name) ? value.inputs[name] : undefined;
      if (arg.kind !== 'literal' || input?.type.kind !== 'text') continue;
      const rpc = input.type.choice;
      const options = rpc === undefined ? undefined : choices.get(rpc);
      if (options === undefined) continue;
      const stored = choiceValue(options, String(arg.value));
      if (stored === undefined) {
        this.#problem({
          blockId,
          field: key,
          message: `${input.label} of ${value.label}: no option "${String(arg.value)}"`,
        });
      } else next[name] = { ...arg, value: stored };
    }
    return next as A;
  }

  #type(expr: Expr, env: Env): Typed {
    if (expr.kind === 'call') {
      // `now` is the current time, `random` a number, `pick` text.
      const type = expr.fn === 'random' ? NUMBER : expr.fn === 'now' ? TIME : TEXT;
      const chained = chainType(type, expr.formats);
      if (!chained.ok) return formatMisfit(chained, expr.formats);
      return { ok: true, type: chained.type, mayBeMissing: false };
    }
    const typed = this.#typePath(expr, env);
    if (!typed.ok) return typed;
    const chained = chainType(typed.type, expr.formats);
    if (!chained.ok) return formatMisfit(chained, expr.formats);
    return {
      ok: true,
      type: chained.type,
      mayBeMissing: typed.mayBeMissing && expr.fallback === undefined,
    };
  }

  #typePath(expr: PathExpr, env: Env): Typed {
    const [root, second, ...rest] = expr.path;
    if (root === undefined) return { ok: false, message: 'Empty value' };
    if (this.#onlyWhen && root !== 'vars' && !env.roots.types.has(root))
      return { ok: false, message: ONLY_WHEN_VALUES };
    if (root === 'steps') {
      if (!second?.startsWith('#')) return { ok: false, message: 'Unknown step' };
      const id = second.slice(1);
      const outputs = env.steps.get(id);
      if (outputs === undefined) {
        const name = this.#names.get(id);
        return {
          ok: false,
          message:
            name === undefined ? `Unknown step "${second}"` : `${name} is not available here`,
        };
      }
      return walkFields(
        { kind: 'object', fields: outputs },
        rest,
        false,
        this.#names.get(id) ?? id,
      );
    }
    if (root === 'vars') {
      const variable =
        second?.startsWith('#') === true ? this.#variable(second.slice(1)) : undefined;
      if (variable === undefined)
        return { ok: false, message: `Unknown variable "${second ?? ''}"` };
      if (rest.length > 0) return { ok: false, message: `${variable.name} has no fields` };
      const problem = this.#args(
        expr,
        variable.scope === 'viewer' ? { viewer: field({ kind: 'viewer' }, 'Viewer') } : {},
        env,
        variable.name,
      );
      if (problem !== undefined) return { ok: false, message: problem };
      return { ok: true, type: variableType(variable.type), mayBeMissing: false };
    }
    const rootType = env.roots.types.get(root);
    if (rootType !== undefined) {
      if (Object.keys(expr.args).length > 0)
        return { ok: false, message: `${root} takes no arguments` };
      const walked = walkFields(
        rootType,
        second === undefined ? [] : [second, ...rest],
        env.roots.optional.has(root),
        root,
      );
      if (walked.ok && walked.type.kind === 'unsupported' && walked.type.why === DIFFERS)
        return { ok: false, message: `"${expr.path.join('.')}" ${DIFFERS}` };
      return walked;
    }
    const value = this.#context.catalog.values.find(
      (v) => v.plugin === root && v.member === second,
    );
    if (value !== undefined) {
      const problem = this.#args(expr, value.inputs, env, value.label);
      if (problem !== undefined) return { ok: false, message: problem };
      return walkFields(value.output, rest, value.mayBeMissing, value.label);
    }
    const step = this.#context.catalog.steps.find(
      (s) => s.plugin === root && s.member === second && s.query === true,
    );
    if (step !== undefined) {
      return {
        ok: false,
        message: `${step.label} is a step now: add a ${step.label} step and use its output`,
      };
    }
    return { ok: false, message: `Unknown value "${expr.path.join('.')}"` };
  }

  /** Checks the arguments of a plugin value or variable; missing ones need a default. */
  #args(
    expr: PathExpr,
    inputs: Readonly<Record<string, FlowField>>,
    env: Env,
    what: string,
  ): string | undefined {
    for (const [name, arg] of Object.entries(expr.args)) {
      const input = Object.hasOwn(inputs, name) ? inputs[name] : undefined;
      if (input === undefined) return `${what} has no input "${name}"`;
      const typed = arg.kind === 'literal' ? literalType(arg) : this.#typePath(arg, env);
      if (!typed.ok) return typed.message;
      if (!assignable(typed.type, input.type)) {
        return `${input.label} of ${what}: expected ${KIND_NAMES[input.type.kind][1]}, got ${KIND_NAMES[typed.type.kind][1]}`;
      }
      if (arg.kind === 'literal') {
        const problem = fixedProblem(arg.value, input.type);
        if (problem !== undefined) return `${input.label} of ${what}: ${problem}`;
      }
    }
    for (const [name, input] of Object.entries(inputs)) {
      if (Object.hasOwn(expr.args, name) || input.optional) continue;
      if (defaultExpr(input.type, env.roots) === undefined)
        return `${input.label} of ${what} needs a value`;
    }
    return undefined;
  }
}

function withStep(env: Env, id: string, outputs: Readonly<Record<string, FlowField>>): Env {
  return { roots: env.roots, steps: new Map([...env.steps, [id, outputs]]) };
}

function field(type: FlowType, label: string): FlowField {
  return { type, optional: false, label };
}

/** Comparisons accept text for text and numbers for numbers, without bounds. */
function loosen(type: FlowType): FlowType {
  if (type.kind === 'number') return NUMBER;
  if (type.kind === 'text') return TEXT;
  return type;
}

function literalType(literal: Literal): Typed {
  return { ok: true, type: typeof literal.value === 'number' ? NUMBER : TEXT, mayBeMissing: false };
}

function typeOfFixed(value: unknown): FlowType {
  if (typeof value === 'number') return NUMBER;
  if (typeof value === 'boolean') return YESNO;
  if (Array.isArray(value))
    return { kind: 'list', of: value.length > 0 ? typeOfFixed(value[0]) : TEXT };
  return TEXT;
}

function walkFields(
  type: FlowType,
  path: readonly string[],
  missing: boolean,
  what: string,
): Typed {
  let current = type;
  let mayBeMissing = missing;
  let label = what;
  for (const key of path) {
    const fields = fieldsOfType(current);
    const next = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (next === undefined) return { ok: false, message: `${label} has no field "${key}"` };
    current = next.type;
    mayBeMissing ||= next.optional;
    label = next.label;
  }
  return { ok: true, type: current, mayBeMissing };
}

function reportParse(errors: readonly TemplateError[], report: (message: string) => void): void {
  for (const error of errors) report(error.message);
}

const CONNECTION = /^[a-z][a-z0-9-]*:.+$/;
const PLATFORM = /^[a-z][a-z0-9-]*$/;

/** Why a fixed value doesn't fit `type`, or undefined when it does. */
export function fixedProblem(value: unknown, type: FlowType): string | undefined {
  switch (type.kind) {
    case 'text':
      if (typeof value !== 'string') return 'Expected text';
      if (type.values !== undefined && !type.values.includes(value))
        return `Must be one of ${type.values.join(', ')}`;
      return undefined;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'Expected a number';
      if (type.integer && !Number.isInteger(value)) return 'Expected a whole number';
      if (type.min !== undefined && value < type.min) return `Must be at least ${String(type.min)}`;
      if (type.max !== undefined && value > type.max) return `Must be at most ${String(type.max)}`;
      return undefined;
    case 'yesno':
      return typeof value === 'boolean' ? undefined : 'Expected yes or no';
    case 'time':
      return typeof value === 'number' && Number.isInteger(value) ? undefined : 'Expected a time';
    case 'connection':
      return typeof value === 'string' && CONNECTION.test(value)
        ? undefined
        : 'Expected a connection id';
    case 'target':
      if (typeof value === 'string' && CONNECTION.test(value)) return undefined;
      if (typeof value === 'object' && value !== null) {
        const target = value as { connection?: unknown; platform?: unknown };
        if (typeof target.connection === 'string' && CONNECTION.test(target.connection))
          return undefined;
        if (typeof target.platform === 'string' && PLATFORM.test(target.platform)) return undefined;
      }
      return 'Expected a connection or a platform';
    case 'viewer':
      return 'Choose a viewer value; viewers can not be typed in';
    case 'list':
      if (!Array.isArray(value)) return 'Expected a list';
      return value
        .map((item) => fixedProblem(item, type.of))
        .find((problem) => problem !== undefined);
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? undefined
        : 'Expected an object';
    case 'unsupported':
      return `Flows can not fill this value (${type.why})`;
  }
}

function named(expr: Expr, variables: readonly Pick<Variable, 'id' | 'name'>[]): Expr {
  if (expr.kind !== 'path') return expr;
  const [root, second, ...rest] = expr.path;
  if (root !== 'vars' || second?.startsWith('#') !== true) return expr;
  const name = variables.find((v) => `#${v.id}` === second)?.name;
  return name === undefined ? expr : { ...expr, path: ['vars', name, ...rest] };
}

function describeSetting(
  setting: Setting,
  variables: readonly Pick<Variable, 'id' | 'name'>[],
): string {
  switch (setting.kind) {
    case 'fixed':
      return JSON.stringify(setting.value);
    case 'value': {
      const parsed = parseExpr(setting.expr);
      return parsed.ok ? printExpr(named(parsed.expr, variables)) : setting.expr;
    }
    case 'text': {
      const parsed = parseTemplate(setting.template);
      const template = parsed.ok
        ? printTemplate({
            parts: parsed.template.parts.map((part) =>
              typeof part === 'string' ? part : named(part, variables),
            ),
          })
        : setting.template;
      return JSON.stringify(template);
    }
  }
}

/** A check as people read it: `message.text contains "!hydrate"`, variables by name. */
export function describeCheck(
  check: Check,
  variables: readonly Pick<Variable, 'id' | 'name'>[],
): string {
  const words = [
    describeSetting(check.left, variables),
    ...(check.not ? ['not'] : []),
    OPERATOR_LABELS[check.op],
    ...(check.right === undefined ? [] : [describeSetting(check.right, variables)]),
  ];
  return words.join(' ');
}

/**
 * The check to blame when a condition is false: for "all of", the first item that fails; for
 * "any of" (or a negated group), its first item. Groups are entered. `passes` evaluates a check
 * including its "not".
 */
export function firstFailing(
  condition: Condition,
  passes: (check: Check) => boolean,
): Check | undefined {
  const holds = (item: Check | Condition): boolean => {
    if (isCheck(item)) return passes(item);
    const results = item.items.map(holds);
    const value = item.match === 'all' ? results.every(Boolean) : results.some(Boolean);
    return item.not ? !value : value;
  };
  const firstCheck = (item: Check | Condition): Check | undefined =>
    isCheck(item) ? item : item.items.map(firstCheck).find((found) => found !== undefined);
  if (holds(condition)) return undefined;
  const blamed =
    condition.match === 'all' && !condition.not
      ? condition.items.find((item) => !holds(item))
      : condition.items[0];
  if (blamed === undefined) return undefined;
  if (isCheck(blamed)) return blamed;
  return firstFailing(blamed, passes) ?? firstCheck(blamed);
}

/** Checks and normalizes a flow for storage. A flow with errors may be saved, not switched on. */
export function normalizeFlow(
  flow: Flow,
  context: FlowContext,
): { flow: Flow; problems: Problem[] } {
  const checker = new Checker(flow, context);
  const normalized = checker.run();
  return { flow: normalized, problems: checker.problems };
}
