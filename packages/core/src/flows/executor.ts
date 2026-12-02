/**
 * Runs one flow (or subflow) to its end: steps, If, loops, Wait, variables, subflows, failure
 * handling and retries, within the run limits. Produces the run's status, summary and trace.
 */
import {
  paramField,
  toText,
  paramType,
  type Block,
  type Condition,
  type Flow,
  type RunStatus,
  type Setting,
} from '@petalbot/flows';
import { PluginUnavailableError, RpcTimeoutError, type FailureReason } from '@petalbot/sdk';
import { errorMessage } from '../names.ts';
import { evaluateCheck } from './checks.ts';
import { isError, outcomeOf, type BlockFailure, type End, type FirstError } from './outcome.ts';
import { resolveSetting, type SettingResult, type ValueCache } from './resolve.ts';
import { childScope, type RunScope } from './scope.ts';
import type { ViewerKey } from './variable-store.ts';

export interface Limits {
  readonly maxSteps: number;
  readonly maxRunMs: number;
  readonly maxWaitMs: number;
  readonly maxSubflowDepth: number;
  readonly maxRepeat: number;
  readonly maxItems: number;
}

/** The default limits of a run. */
export const DEFAULT_LIMITS: Limits = {
  maxSteps: 1000,
  maxRunMs: 6 * 60 * 60 * 1000,
  maxWaitMs: 60 * 60 * 1000,
  maxSubflowDepth: 16,
  maxRepeat: 100,
  maxItems: 100,
};

export const MAX_TRACE_ENTRIES = 1000;

export interface TraceEntry {
  readonly blockId: string;
  status: 'ok' | 'failed' | 'skipped';
  inputs?: Readonly<Record<string, unknown>>;
  outputs?: Readonly<Record<string, unknown>>;
  failure?: BlockFailure;
  readonly warnings: string[];
  readonly startedAt: number;
  ms: number;
  lanes?: {
    then?: TraceEntry[];
    else?: TraceEntry[];
    failure?: TraceEntry[];
    iterations?: TraceEntry[][];
    subflow?: TraceEntry[];
  };
}

export interface RunRecord {
  readonly trace: TraceEntry[];
  /** A subflow's outputs. */
  readonly outputs?: Readonly<Record<string, unknown>>;
  /** More than MAX_TRACE_ENTRIES blocks ran; the rest is not recorded. */
  readonly truncated?: boolean;
}

export interface ExecuteOptions {
  readonly signal: AbortSignal;
  readonly limits: Limits;
  readonly subflows: (id: string) => Flow | undefined;
  /** Subflow nesting of this flow; 0 for a triggered run. */
  readonly depth: number;
  readonly now: () => number;
  /** Rejects or resolves early when `signal` aborts. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface Execution {
  readonly status: RunStatus;
  readonly summary: string;
  readonly record: RunRecord;
}

interface Frame {
  readonly scope: RunScope;
  readonly outputs: Record<string, unknown>;
  readonly depth: number;
}

const ABORTED = 'Took longer than 6 hours';
const MAX_TEXT = 1000;
const MAX_LIST = 50;

/** Keeps trace values small: long texts and lists are cut. */
export function truncate(value: unknown, depth = 0): unknown {
  if (typeof value === 'string')
    return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}...` : value;
  if (depth > 5) return '...';
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_LIST).map((item) => truncate(item, depth + 1));
    return value.length > MAX_LIST
      ? [...items, `... ${String(value.length - MAX_LIST)} more`]
      : items;
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, truncate(item, depth + 1)]),
    );
  }
  return value;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function isFailureResult(
  output: unknown,
): output is { reason: FailureReason; error: { code: string }; message?: string } {
  return isRecord(output) && output.ok === false && typeof output.reason === 'string';
}

function thrownFailure(error: unknown): BlockFailure {
  if (error instanceof PluginUnavailableError) {
    return { reason: 'error', message: `Plugin ${error.pluginId} is not running` };
  }
  if (error instanceof RpcTimeoutError) {
    return { reason: 'error', message: `${error.message} (it may have happened anyway)` };
  }
  return { reason: 'error', message: errorMessage(error) };
}

function settingFailure(result: Exclude<SettingResult, { ok: true }>): BlockFailure {
  return 'missing' in result
    ? { reason: 'not-found', code: 'missing-value', message: `${result.missing} is missing` }
    : { reason: 'error', message: result.error };
}

class Run {
  readonly #options: ExecuteOptions;
  #steps = 0;
  #traced = 0;
  truncated = false;
  firstError: FirstError | undefined;

  constructor(options: ExecuteOptions) {
    this.#options = options;
  }

  #entry(block: Block): TraceEntry {
    return { blockId: block.id, status: 'ok', warnings: [], startedAt: this.#options.now(), ms: 0 };
  }

  #record(trace: TraceEntry[], entry: TraceEntry): void {
    if (this.#traced >= MAX_TRACE_ENTRIES) {
      this.truncated = true;
      return;
    }
    this.#traced += 1;
    trace.push(entry);
  }

  #skipped(blocks: readonly Block[]): TraceEntry[] {
    return blocks.map((block) => ({ ...this.#entry(block), status: 'skipped' as const }));
  }

  async lane(blocks: readonly Block[], frame: Frame, trace: TraceEntry[]): Promise<End> {
    for (const [index, block] of blocks.entries()) {
      if (this.#options.signal.aborted) {
        trace.push(...this.#skipped(blocks.slice(index)));
        return { kind: 'aborted', message: ABORTED };
      }
      const entry = this.#entry(block);
      this.#steps += 1;
      const end =
        this.#steps > this.#options.limits.maxSteps
          ? this.#failNow(block, entry, {
              reason: 'error',
              message: `Too many steps (more than ${String(this.#options.limits.maxSteps)})`,
            })
          : await this.#block(block, frame, entry);
      entry.ms = this.#options.now() - entry.startedAt;
      this.#record(trace, entry);
      if (end.kind !== 'completed') {
        trace.push(...this.#skipped(blocks.slice(index + 1)));
        return end;
      }
    }
    return { kind: 'completed' };
  }

  /** Fails a block without its failure handling (limits). */
  #failNow(block: Block, entry: TraceEntry, failure: BlockFailure): End {
    entry.status = 'failed';
    entry.failure = failure;
    this.#note(block.name, failure);
    return { kind: 'failed', at: block.name, failure, handled: false };
  }

  #note(at: string, failure: BlockFailure): void {
    if (isError(failure)) this.firstError ??= { at, message: failure.message };
  }

  /** Applies the block's "If this fails". */
  async #fail(block: Block, failure: BlockFailure, frame: Frame, entry: TraceEntry): Promise<End> {
    entry.status = 'failed';
    entry.failure = failure;
    this.#note(block.name, failure);
    const onFailure = 'onFailure' in block ? block.onFailure : { mode: 'stop' as const };
    if (onFailure.mode === 'continue') return { kind: 'completed' };
    if (onFailure.mode === 'stop')
      return { kind: 'failed', at: block.name, failure, handled: false };
    const path: TraceEntry[] = [];
    const end = await this.lane(onFailure.blocks, frame, path);
    entry.lanes = { ...entry.lanes, failure: path };
    // A failure path never rejoins: it ends the flow, with its own end if it failed itself.
    if (end.kind === 'failed' || end.kind === 'failBlock' || end.kind === 'aborted') return end;
    return { kind: 'failed', at: block.name, failure, handled: true };
  }

  async #resolve(
    setting: Setting,
    field: Parameters<typeof resolveSetting>[1],
    frame: Frame,
    cache: ValueCache,
    entry: TraceEntry,
  ): Promise<SettingResult> {
    const result = await resolveSetting(setting, field, frame.scope, cache);
    if (result.ok) entry.warnings.push(...result.warnings);
    return result;
  }

  async #block(block: Block, frame: Frame, entry: TraceEntry): Promise<End> {
    switch (block.type) {
      case 'step':
        return this.#step(block, frame, entry);
      case 'if':
        return this.#if(block, frame, entry);
      case 'forEach':
        return this.#forEach(block, frame, entry);
      case 'repeat':
        return this.#repeat(block, frame, entry);
      case 'wait': {
        const seconds = await this.#resolve(block.seconds, undefined, frame, new Map(), entry);
        if (!seconds.ok) return this.#fail(block, settingFailure(seconds), frame, entry);
        const ms = Math.min(
          Math.max(0, Number(seconds.value) * 1000),
          this.#options.limits.maxWaitMs,
        );
        entry.inputs = { seconds: ms / 1000 };
        try {
          await this.#options.sleep(ms, this.#options.signal);
        } catch {
          return { kind: 'aborted', message: ABORTED };
        }
        return this.#options.signal.aborted
          ? { kind: 'aborted', message: ABORTED }
          : { kind: 'completed' };
      }
      case 'setVariable':
      case 'addVariable':
      case 'resetVariable':
        return this.#variable(block, frame, entry);
      case 'runSubflow':
        return this.#subflow(block, frame, entry);
      case 'setOutput': {
        const resolved = await this.#resolve(block.value, undefined, frame, new Map(), entry);
        if (!resolved.ok) return this.#fail(block, settingFailure(resolved), frame, entry);
        frame.outputs[block.output] = resolved.value;
        entry.outputs = { [block.output]: truncate(resolved.value) };
        return { kind: 'completed' };
      }
      case 'stop':
        return { kind: 'stopped' };
      case 'fail': {
        const reason = await this.#resolve(block.reason, undefined, frame, new Map(), entry);
        return { kind: 'failBlock', reason: reason.ok ? String(reason.value) : block.name };
      }
    }
  }

  async #step(
    block: Extract<Block, { type: 'step' }>,
    frame: Frame,
    entry: TraceEntry,
  ): Promise<End> {
    const id = `${block.call.plugin}.${block.call.member}`;
    const found = frame.scope.catalog.steps.find((s) => s.id === id);
    if (found === undefined) {
      return this.#fail(
        block,
        { reason: 'error', message: `${id} is not offered to flows` },
        frame,
        entry,
      );
    }
    const cache: ValueCache = new Map();
    const input: Record<string, unknown> = {};
    for (const [key, setting] of Object.entries(block.settings)) {
      const field = Object.hasOwn(found.inputs, key) ? found.inputs[key] : undefined;
      const resolved = await this.#resolve(setting, field, frame, cache, entry);
      if (!resolved.ok) {
        entry.inputs = truncate(input) as Record<string, unknown>;
        return this.#fail(block, settingFailure(resolved), frame, entry);
      }
      if (resolved.value !== undefined) input[key] = resolved.value;
    }
    entry.inputs = truncate(input) as Record<string, unknown>;
    const times = block.retry?.times ?? 0;
    for (let attempt = 0; ; attempt += 1) {
      let output: unknown;
      try {
        output = await frame.scope.call(
          id,
          Object.keys(found.inputs).length === 0 ? undefined : input,
        );
      } catch (error) {
        // "Not running" is detected before the call, so nothing happened: it may be retried.
        if (
          error instanceof PluginUnavailableError &&
          attempt < times &&
          (await this.#pause(attempt))
        )
          continue;
        return this.#fail(block, thrownFailure(error), frame, entry);
      }
      if (isFailureResult(output)) {
        if (output.reason === 'rate-limited' && attempt < times && (await this.#pause(attempt)))
          continue;
        return this.#fail(
          block,
          {
            reason: output.reason,
            code: output.error.code,
            message: output.message ?? output.error.code,
          },
          frame,
          entry,
        );
      }
      const fields = isRecord(output)
        ? Object.fromEntries(Object.entries(output).filter(([key]) => key !== 'ok'))
        : { result: output };
      const outputs = found.wholeOutput === undefined ? fields : { [found.wholeOutput]: fields };
      frame.scope.steps.set(block.id, outputs);
      entry.outputs = truncate(outputs) as Record<string, unknown>;
      return { kind: 'completed' };
    }
  }

  /** Waits 1 s x the attempt number before a retry; false when the run was aborted. */
  async #pause(attempt: number): Promise<boolean> {
    try {
      await this.#options.sleep(1000 * (attempt + 1), this.#options.signal);
    } catch {
      return false;
    }
    return !this.#options.signal.aborted;
  }

  async #condition(
    condition: Condition,
    frame: Frame,
    cache: ValueCache,
    entry: TraceEntry,
  ): Promise<{ ok: true; value: boolean } | { ok: false; failure: BlockFailure }> {
    const results: boolean[] = [];
    for (const item of condition.items) {
      if ('match' in item) {
        const nested = await this.#condition(item, frame, cache, entry);
        if (!nested.ok) return nested;
        results.push(nested.value);
        continue;
      }
      const read = async (setting: Setting | undefined) => {
        if (setting === undefined) return { ok: true as const, value: undefined };
        // In checks a missing value is no failure: it is simply not set.
        const resolved = await this.#resolve(
          { ...setting, ...(setting.kind === 'value' ? { ifMissing: 'empty' as const } : {}) },
          undefined,
          frame,
          cache,
          entry,
        );
        return resolved;
      };
      const left = await read(item.left);
      if (!left.ok) return { ok: false, failure: settingFailure(left) };
      const right = await read(item.right);
      if (!right.ok) return { ok: false, failure: settingFailure(right) };
      let passed: boolean;
      try {
        passed = evaluateCheck(item.op, left.value, right.value);
      } catch (error) {
        return { ok: false, failure: { reason: 'error', message: errorMessage(error) } };
      }
      results.push(item.not ? !passed : passed);
    }
    const value = condition.match === 'all' ? results.every(Boolean) : results.some(Boolean);
    return { ok: true, value: condition.not ? !value : value };
  }

  async #if(block: Extract<Block, { type: 'if' }>, frame: Frame, entry: TraceEntry): Promise<End> {
    const result = await this.#condition(block.condition, frame, new Map(), entry);
    if (!result.ok) return this.#fail(block, result.failure, frame, entry);
    const taken: TraceEntry[] = [];
    const end = await this.lane(result.value ? block.then : block.else, frame, taken);
    entry.outputs = { result: result.value };
    entry.lanes = result.value
      ? { then: taken, else: this.#skipped(block.else) }
      : { then: this.#skipped(block.then), else: taken };
    return end;
  }

  async #forEach(
    block: Extract<Block, { type: 'forEach' }>,
    frame: Frame,
    entry: TraceEntry,
  ): Promise<End> {
    const list = await this.#resolve(block.list, undefined, frame, new Map(), entry);
    if (!list.ok) return this.#fail(block, settingFailure(list), frame, entry);
    if (!Array.isArray(list.value)) {
      return this.#fail(block, { reason: 'error', message: 'Expected a list' }, frame, entry);
    }
    const items: readonly unknown[] = list.value;
    if (items.length > this.#options.limits.maxItems) {
      const message = `The list has more than ${String(this.#options.limits.maxItems)} items`;
      return this.#fail(block, { reason: 'error', message }, frame, entry);
    }
    return this.#iterate(
      block,
      items.length,
      (index) => ({ item: items[index], index }),
      frame,
      entry,
    );
  }

  async #repeat(
    block: Extract<Block, { type: 'repeat' }>,
    frame: Frame,
    entry: TraceEntry,
  ): Promise<End> {
    const times = await this.#resolve(block.times, undefined, frame, new Map(), entry);
    if (!times.ok) return this.#fail(block, settingFailure(times), frame, entry);
    const count = Math.floor(Number(times.value));
    if (!Number.isFinite(count) || count > this.#options.limits.maxRepeat) {
      const message = `Repeat runs at most ${String(this.#options.limits.maxRepeat)} times`;
      return this.#fail(block, { reason: 'error', message }, frame, entry);
    }
    entry.inputs = { times: count };
    return this.#iterate(block, Math.max(0, count), (index) => ({ index }), frame, entry);
  }

  async #iterate(
    block: Extract<Block, { type: 'forEach' | 'repeat' }>,
    count: number,
    outputs: (index: number) => Record<string, unknown>,
    frame: Frame,
    entry: TraceEntry,
  ): Promise<End> {
    const iterations: TraceEntry[][] = [];
    entry.lanes = { iterations };
    for (let index = 0; index < count; index += 1) {
      frame.scope.steps.set(block.id, outputs(index));
      const trace: TraceEntry[] = [];
      iterations.push(trace);
      const end = await this.lane(block.body, frame, trace);
      if (end.kind !== 'completed') return end;
    }
    return { kind: 'completed' };
  }

  async #variable(
    block: Extract<Block, { type: 'setVariable' | 'addVariable' | 'resetVariable' }>,
    frame: Frame,
    entry: TraceEntry,
  ): Promise<End> {
    const { variables } = frame.scope;
    const variable = variables.get(block.variable);
    if (variable === undefined) {
      return this.#fail(
        block,
        { reason: 'error', message: 'The variable no longer exists' },
        frame,
        entry,
      );
    }
    const cache: ValueCache = new Map();
    let viewer: ViewerKey | undefined;
    if (variable.scope === 'viewer') {
      if (block.viewer === undefined) {
        return this.#fail(
          block,
          { reason: 'error', message: 'Viewer needs a value' },
          frame,
          entry,
        );
      }
      const resolved = await this.#resolve(block.viewer, undefined, frame, cache, entry);
      if (!resolved.ok) return this.#fail(block, settingFailure(resolved), frame, entry);
      // Never fall back to the global value of a per-viewer variable.
      if (resolved.value === undefined || resolved.value === null) {
        return this.#fail(
          block,
          { reason: 'not-found', code: 'missing-value', message: 'The viewer is missing' },
          frame,
          entry,
        );
      }
      viewer = resolved.value as ViewerKey;
    }
    try {
      let value: unknown;
      if (block.type === 'resetVariable') value = variables.reset(variable.id, viewer);
      else {
        const setting = block.type === 'setVariable' ? block.value : block.amount;
        const resolved = await this.#resolve(setting, undefined, frame, cache, entry);
        if (!resolved.ok) return await this.#fail(block, settingFailure(resolved), frame, entry);
        if (block.type === 'addVariable') {
          const amount = Number(resolved.value);
          if (!Number.isFinite(amount)) {
            return await this.#fail(
              block,
              { reason: 'error', message: 'The amount is not a number' },
              frame,
              entry,
            );
          }
          value = variables.add(variable.id, amount, viewer);
        } else {
          const converted = toVariableValue(variable.type, resolved.value);
          if (converted === undefined) {
            return await this.#fail(
              block,
              {
                reason: 'error',
                message: `The value does not fit ${variable.name} (${variable.type})`,
              },
              frame,
              entry,
            );
          }
          value = variables.write(variable.id, converted, viewer);
        }
      }
      entry.outputs = { value };
      return { kind: 'completed' };
    } catch (error) {
      return this.#fail(block, thrownFailure(error), frame, entry);
    }
  }

  async #subflow(
    block: Extract<Block, { type: 'runSubflow' }>,
    frame: Frame,
    entry: TraceEntry,
  ): Promise<End> {
    const problem = (message: string): BlockFailure => ({
      reason: 'error',
      message: `Subflow ${block.name}: ${message}`,
    });
    if (frame.depth + 1 > this.#options.limits.maxSubflowDepth) {
      return this.#fail(
        block,
        {
          reason: 'error',
          message: `Subflows are nested deeper than ${String(this.#options.limits.maxSubflowDepth)}`,
        },
        frame,
        entry,
      );
    }
    const subflow = this.#options.subflows(block.subflow);
    if (subflow?.kind !== 'subflow')
      return this.#fail(block, problem('it no longer exists'), frame, entry);
    const roots = new Map<string, unknown>();
    const types = new Map(subflow.inputs.map((param) => [param.name, paramType(param.type)]));
    const cache: ValueCache = new Map();
    for (const param of subflow.inputs) {
      const field = paramField(param);
      const setting = Object.hasOwn(block.inputs, param.name)
        ? block.inputs[param.name]
        : undefined;
      if (setting === undefined)
        return this.#fail(block, problem(`${field.label} needs a value`), frame, entry);
      // Inputs are passed by value: read once, now.
      const resolved = await this.#resolve(setting, field, frame, cache, entry);
      if (!resolved.ok) return this.#fail(block, settingFailure(resolved), frame, entry);
      if (!fitsParam(param.type, resolved.value)) {
        return this.#fail(
          block,
          problem(`${field.label} does not fit (${param.type})`),
          frame,
          entry,
        );
      }
      roots.set(param.name, resolved.value);
    }
    entry.inputs = truncate(Object.fromEntries(roots)) as Record<string, unknown>;
    const child: Frame = {
      scope: childScope(frame.scope, roots, { types, optional: new Set() }),
      outputs: {},
      depth: frame.depth + 1,
    };
    const trace: TraceEntry[] = [];
    entry.lanes = { subflow: trace };
    const end = await this.lane(subflow.blocks, child, trace);
    if (end.kind === 'aborted') return end;
    if (end.kind === 'failed') return this.#fail(block, end.failure, frame, entry);
    if (end.kind === 'failBlock') {
      return this.#fail(
        block,
        { reason: 'custom', code: 'subflow-failed', message: end.reason },
        frame,
        entry,
      );
    }
    frame.scope.steps.set(block.id, child.outputs);
    entry.outputs = truncate(child.outputs) as Record<string, unknown>;
    return { kind: 'completed' };
  }
}

function toVariableValue(
  type: 'number' | 'text' | 'yesno',
  value: unknown,
): number | string | boolean | undefined {
  if (type === 'number') {
    const number = Number(value);
    return value === '' || value === undefined || !Number.isFinite(number) ? undefined : number;
  }
  if (type === 'text') return toText(value);
  return typeof value === 'boolean' ? value : undefined;
}

/** Whether a value fits a subflow input of `type`. */
export function fitsParam(type: string, value: unknown): boolean {
  switch (type) {
    case 'number':
      return typeof value === 'number';
    case 'yesno':
      return typeof value === 'boolean';
    case 'viewer':
      return (
        isRecord(value) && typeof value.id === 'string' && typeof value.connection === 'string'
      );
    default:
      return typeof value === 'string';
  }
}

/** Runs `flow` in `scope` until it ends. */
export async function executeFlow(
  flow: Flow,
  scope: RunScope,
  options: ExecuteOptions,
): Promise<Execution> {
  const run = new Run(options);
  const frame: Frame = { scope, outputs: {}, depth: options.depth };
  const trace: TraceEntry[] = [];
  const end = await run.lane(flow.blocks, frame, trace);
  const { status, summary } = outcomeOf(end, run.firstError);
  return {
    status,
    summary,
    record: {
      trace,
      ...(flow.kind === 'subflow'
        ? { outputs: truncate(frame.outputs) as Record<string, unknown> }
        : {}),
      ...(run.truncated ? { truncated: true } : {}),
    },
  };
}
