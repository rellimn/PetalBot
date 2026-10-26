/**
 * The flow engine: listens for triggers, starts runs (parallel, flood-capped, or one at a time),
 * executes them inside their trigger's causation and keeps the run log. Runs live in memory only.
 */
import { monotonicFactory } from 'ulid';
import {
  buildCatalog,
  withTriggerFields,
  describeCheck,
  type Catalog,
  type Condition,
  type Flow,
  type Variable,
} from '@petalbot/flows';
import {
  ValidationError,
  describeActor,
  type Actor,
  type EventEnvelope,
  type Logger,
  type Via,
} from '@petalbot/sdk';
import { outsideActor } from '../actor-scope.ts';
import type { Kernel } from '../kernel.ts';
import { errorMessage } from '../names.ts';
import type { PluginManager } from '../plugin-manager.ts';
import { outsidePlugin } from '../plugin-scope.ts';
import { attentionOf } from './attention.ts';
import { DEFAULT_LIMITS, executeFlow, fitsParam, truncate, type Limits } from './executor.ts';
import type { FlowStore, StoredFlow } from './flow-store.ts';
import type { RunStore, RunSummary } from './run-store.ts';
import { checkOnlyWhen } from './only-when.ts';
import { createScope, eventRoots } from './scope.ts';
import { matchesFilter, triggerRoots, type TriggerInput } from './triggers.ts';
import type { VariableChange, VariableStore } from './variable-store.ts';

export type { RunSummary } from './run-store.ts';

/** Concurrency and retention. */
export interface EngineLimits extends Limits {
  /** Runs of one flow at the same time; more are dropped. */
  readonly maxConcurrent: number;
  /** Waiting triggers of a "one run at a time" flow; more are dropped. */
  readonly maxQueue: number;
  /** Triggers at this causation depth start no run (the bus limit). */
  readonly maxDepth: number;
  readonly keepRunsPerFlow: number;
  readonly keepRunsMs: number;
}

export const DEFAULT_ENGINE_LIMITS: EngineLimits = {
  ...DEFAULT_LIMITS,
  maxConcurrent: 10,
  maxQueue: 50,
  maxDepth: 16,
  keepRunsPerFlow: 200,
  keepRunsMs: 30 * 24 * 60 * 60 * 1000,
};

/** One show across every platform: resets and "only while live" follow it, not each connection. */
const SHOW_STARTED = 'stream.showStarted';
const STREAM_SHOW = 'stream.show';
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const REFRESH_DEBOUNCE_MS = 100;

export interface FlowEngineOptions {
  readonly kernel: Kernel;
  readonly manager: PluginManager;
  readonly flows: FlowStore;
  readonly variables: VariableStore;
  readonly runs: RunStore;
  readonly logger: Logger;
  readonly now?: () => number;
  readonly limits?: Partial<EngineLimits>;
  /** Waits (Wait blocks, retries). Default: a timer that stops on abort. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** The instance's time zone, read per run. Default: the server's. */
  readonly timeZone?: () => string;
}

/** Thrown for requests the engine can't run (wrong trigger kind, unknown flow). */
export class FlowRunError extends Error {}

interface Queued {
  readonly flowId: string;
  readonly input: TriggerInput;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function isFromBot(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'fromBot' in payload &&
    payload.fromBot === true
  );
}

const VARIABLE_NOTIFY_MS = 1000;
const UNREADABLE_WARN_MS = 60 * 60 * 1000;

function startOfDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export class FlowEngine {
  readonly #kernel: Kernel;
  readonly #manager: PluginManager;
  readonly #flows: FlowStore;
  readonly #variables: VariableStore;
  readonly #runs: RunStore;
  readonly #logger: Logger;
  readonly #now: () => number;
  readonly #limits: EngineLimits;
  readonly #sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly #timeZone: (() => string) | undefined;
  readonly #ulid = monotonicFactory();
  #catalog: Catalog = buildCatalog([]);
  /** Counts refreshes, so a slow one can't replace the catalog of a later one. */
  #generation = 0;
  /** Enabled flows (subflows excluded), re-read when the store changes. */
  #enabled: readonly StoredFlow[] = [];
  readonly #active = new Map<string, number>();
  readonly #queues = new Map<string, Queued[]>();
  readonly #running = new Set<Promise<void>>();
  readonly #controllers = new Set<AbortController>();
  readonly #schedules = new Map<
    string,
    { timer: ReturnType<typeof setInterval>; minutes: number }
  >();
  readonly #runListeners = new Set<(run: RunSummary) => void>();
  readonly #changeListeners = new Set<() => void>();
  readonly #disposers: (() => void)[] = [];
  /** Skipped events per flow and local day (in memory). */
  readonly #skips = new Map<string, { day: number; count: number }>();
  /** When an unreadable "Only when" was last logged, per flow. */
  readonly #unreadable = new Map<string, number>();
  #refreshTimer: ReturnType<typeof setTimeout> | undefined;
  #variableTimer: ReturnType<typeof setTimeout> | undefined;
  #variablePending = false;
  #stopped = false;

  constructor(options: FlowEngineOptions) {
    this.#kernel = options.kernel;
    this.#manager = options.manager;
    this.#flows = options.flows;
    this.#variables = options.variables;
    this.#runs = options.runs;
    this.#logger = options.logger.child({ component: 'flows' });
    this.#now = options.now ?? Date.now;
    this.#limits = { ...DEFAULT_ENGINE_LIMITS, ...options.limits };
    this.#sleep = options.sleep ?? abortableSleep;
    this.#timeZone = options.timeZone;
  }

  /** Marks runs of the previous process interrupted, reads the plugins and starts listening. */
  async start(): Promise<void> {
    const interrupted = this.#runs.interruptRunning();
    if (interrupted > 0)
      this.#logger.info('Marked flow runs interrupted by the restart', { runs: interrupted });
    this.#reloadEnabled();
    await this.refresh();
    this.#disposers.push(
      this.#kernel.tap((envelope) => {
        this.#onEvent(envelope);
      }),
      this.#variables.onChange((change) => {
        this.#onVariable(change);
        this.#throttledChanged();
      }),
      this.#flows.onChange(() => {
        this.#reloadEnabled();
        this.#armSchedules();
        this.#changed();
      }),
      this.#manager.onChange(() => {
        this.#scheduleRefresh();
      }),
      this.#manager.onRemoved(() => {
        this.#scheduleRefresh();
      }),
    );
    const prune = setInterval(() => {
      this.#prune();
    }, PRUNE_EVERY_MS);
    prune.unref();
    this.#disposers.push(() => {
      clearInterval(prune);
    });
    this.#armSchedules();
  }

  /** Stops listening; runs in progress are cut off and logged as interrupted. */
  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    for (const dispose of this.#disposers.splice(0)) dispose();
    if (this.#refreshTimer !== undefined) clearTimeout(this.#refreshTimer);
    if (this.#variableTimer !== undefined) clearTimeout(this.#variableTimer);
    for (const armed of this.#schedules.values()) clearInterval(armed.timer);
    this.#schedules.clear();
    const dropped = [...this.#queues.values()].reduce((sum, queue) => sum + queue.length, 0);
    if (dropped > 0) this.#logger.warn('Dropped queued flow runs on shutdown', { runs: dropped });
    this.#queues.clear();
    for (const controller of this.#controllers) controller.abort();
    this.#runs.interruptRunning();
    await Promise.race([
      Promise.allSettled([...this.#running]),
      new Promise((resolve) => setTimeout(resolve, 2000).unref()),
    ]);
  }

  /** The blocks plugins offer right now (also those of stopped plugins). */
  catalog(): Catalog {
    return this.#catalog;
  }

  /** Re-reads the contracts and switches off flows that no longer fit. */
  async refresh(): Promise<void> {
    const generation = ++this.#generation;
    const { sources, unloadable } = await this.#manager.contracts();
    const built = await this.#withFields(buildCatalog(sources));
    // A later refresh started meanwhile: its catalog is newer.
    if (generation !== this.#generation) return;
    this.#catalog = built;
    const presence = { discovered: this.#present(), unloadable: new Set(unloadable) };
    for (const stored of this.#flows.list()) {
      if (!stored.enabled) continue;
      const reason = attentionOf(stored.flow, this.#catalog, presence);
      if (reason === undefined) continue;
      this.#logger.warn('Flow switched off: it no longer fits the plugins', {
        flow: stored.flow.id,
        name: stored.flow.name,
        reason,
      });
      this.#flows.setEnabled(stored.flow.id, false, reason);
    }
    this.#changed();
  }

  /** Fills in the typed trigger values plugins list (`fieldsFrom`); a failing plugin is left out. */
  async #withFields(catalog: Catalog): Promise<Catalog> {
    let next = catalog;
    for (const trigger of catalog.triggers) {
      if (trigger.fieldsFrom === undefined) continue;
      next = withTriggerFields(
        next,
        trigger.id,
        await this.#readFields(trigger.id, trigger.fieldsFrom.rpc),
      );
    }
    return next;
  }

  /** What a trigger's fields query answers; undefined (no typed fields) when it fails. */
  async #readFields(triggerId: string, rpc: string): Promise<unknown> {
    try {
      return await this.#kernel.callAsCore(rpc, undefined, {
        actor: { kind: 'plugin', pluginId: 'core' },
        via: { kind: 'flow', flowId: 'catalog', name: 'Catalog', runId: 'catalog' },
      });
    } catch (error) {
      this.#logger.warn('Reading typed trigger values failed', {
        trigger: triggerId,
        error: errorMessage(error),
      });
      return undefined;
    }
  }

  /** Re-reads the typed values of triggers that follow `event` (their `refreshOn`). */
  #refreshFields(event: string): void {
    const following = this.#catalog.triggers.filter((t) => t.fieldsFrom?.refreshOn === event);
    if (following.length === 0) return;
    void (async () => {
      for (const trigger of following) {
        if (trigger.fieldsFrom === undefined) continue;
        const raw = await this.#readFields(trigger.id, trigger.fieldsFrom.rpc);
        // Applied to the catalog as it is now: a refresh may have replaced it meanwhile.
        this.#catalog = withTriggerFields(this.#catalog, trigger.id, raw);
      }
      this.#changed();
    })().catch((error: unknown) => {
      this.#logger.error('Re-reading typed trigger values failed', { error: errorMessage(error) });
    });
  }

  /** Why a flow would be switched off now, if it would. */
  attention(flow: Flow): string | undefined {
    return attentionOf(flow, this.#catalog, {
      discovered: this.#present(),
      unloadable: new Set(),
    });
  }

  /** Discovered plugins plus the built-in ones (the core's own steps). */
  #present(): Set<string> {
    return new Set([...this.#manager.list().map((info) => info.id), ...this.#manager.builtinIds()]);
  }

  onRun(listener: (run: RunSummary) => void): () => void {
    this.#runListeners.add(listener);
    return () => this.#runListeners.delete(listener);
  }

  /** Flows, variables or the catalog changed (the panel refetches). */
  onChange(listener: () => void): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  /** Tells change listeners (the API calls this after variable edits, too). */
  notifyChanged(): void {
    this.#changed();
  }

  /** Starts a run of a flow with a "Manually" trigger. */
  runManually(flowId: string, actor: Actor): { runId: string } {
    const stored = this.#require(flowId);
    const entry = stored.flow.triggers.findIndex((t) => t.type === 'manual');
    if (entry < 0) throw new FlowRunError('Only flows started "Manually" can be run by hand');
    return this.#begin(stored.flow, { kind: 'manual', entry, actor });
  }

  /**
   * Runs a flow (or a draft of it, or a subflow) for real with the given trigger values, marked
   * Test. Event values are validated against the event's schema, the entry's filter values win;
   * "Only when" doesn't stop a test, but `wouldSkip` names the check a real event would fail.
   * Subflow values are its inputs.
   */
  testRun(
    flow: Flow,
    input: { readonly entry: number; readonly values: unknown },
    actor: Actor,
  ): { runId: string; wouldSkip?: string } {
    if (flow.kind === 'subflow') {
      const values = isRecord(input.values) ? input.values : {};
      const issues = flow.inputs.flatMap((param) =>
        fitsParam(param.type, values[param.name])
          ? []
          : [
              {
                code: 'custom' as const,
                path: [param.name],
                message: `Expected ${param.type}`,
                input: values[param.name],
              },
            ],
      );
      if (issues.length > 0) throw new ValidationError('trigger values', issues);
      const inputs = Object.fromEntries(
        flow.inputs.map((param) => [param.name, values[param.name]]),
      );
      return this.#begin(flow, { kind: 'test', entry: input.entry, actor, values: inputs });
    }
    const trigger = flow.triggers[input.entry];
    if (trigger === undefined)
      throw new FlowRunError(`The flow has no trigger ${String(input.entry + 1)}`);
    let checked = input.values;
    if (trigger.type === 'event') {
      const def = this.#kernel.eventDef(trigger.event);
      if (def === undefined)
        throw new FlowRunError(`The plugin of ${trigger.event} is not running`);
      const withFilter = { ...(isRecord(input.values) ? input.values : {}), ...trigger.filter };
      const parsed = def.def.schema.safeParse(withFilter);
      if (!parsed.success)
        throw new ValidationError(`trigger values of ${trigger.event}`, parsed.error.issues);
      checked = parsed.data;
    }
    const test: TriggerInput = { kind: 'test', entry: input.entry, actor, values: checked };
    const wouldSkip = this.#wouldSkip(flow, test);
    return {
      ...this.#begin(flow, test, wouldSkip),
      ...(wouldSkip === undefined ? {} : { wouldSkip }),
    };
  }

  /** The "Only when" check a real event with these values would fail, described. */
  #wouldSkip(flow: Flow, input: TriggerInput): string | undefined {
    const trigger = flow.triggers[input.entry];
    if (trigger?.type !== 'event' && trigger?.type !== 'variable') return undefined;
    if (trigger.onlyWhen === undefined) return undefined;
    const { roots } = triggerRoots(flow, input, {
      catalog: this.#catalog,
      flows: this.#flows.list().map((stored) => stored.flow),
      variables: this.#variables.list(),
    });
    const result = checkOnlyWhen(trigger.onlyWhen, roots, this.#variables);
    if (result.passed) return undefined;
    return 'error' in result
      ? `a check can't be read (${result.error})`
      : describeCheck(result.failing, this.#variables.list());
  }

  /** Resolves when no run is active or queued (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.#running.size > 0) await Promise.allSettled([...this.#running]);
  }

  #require(flowId: string): StoredFlow {
    const stored = this.#flows.get(flowId);
    if (stored?.flow.kind !== 'flow') throw new FlowRunError(`Unknown flow "${flowId}"`);
    return stored;
  }

  #changed(): void {
    for (const listener of [...this.#changeListeners]) listener();
  }

  #reloadEnabled(): void {
    this.#enabled = this.#flows
      .list()
      .filter((stored) => stored.enabled && stored.flow.kind === 'flow');
  }

  #scheduleRefresh(): void {
    if (this.#stopped) return;
    if (this.#refreshTimer !== undefined) clearTimeout(this.#refreshTimer);
    this.#refreshTimer = setTimeout(() => {
      this.#refreshTimer = undefined;
      this.refresh().catch((error: unknown) => {
        this.#logger.error('Reading the flow blocks failed', { error: errorMessage(error) });
      });
    }, REFRESH_DEBOUNCE_MS);
  }

  #onEvent(envelope: EventEnvelope): void {
    if (envelope.name === SHOW_STARTED) this.#resetOnLive();
    this.#refreshFields(envelope.name);
    // The bot's own messages come back from the platform as new events: never react to them,
    // or a flow that replies would answer itself forever.
    if (isFromBot(envelope.payload)) return;
    for (const stored of this.#enabled) {
      const entry = this.#matchEvent(stored.flow, envelope);
      if (entry < 0) continue;
      if (envelope.depth >= this.#limits.maxDepth) {
        this.#logger.warn('Flow run not started: the trigger is at the causation depth limit', {
          flow: stored.flow.id,
          event: envelope.name,
          depth: envelope.depth,
        });
        continue;
      }
      this.#trigger(stored.flow, { kind: 'event', entry, envelope });
    }
  }

  /**
   * The first entry whose event, filter and "Only when" pass (one event starts one run per
   * flow), or -1. An event that passed a filter but no "Only when" counts as skipped.
   */
  #matchEvent(flow: Flow, envelope: EventEnvelope): number {
    let filtered = false;
    for (const [index, trigger] of flow.triggers.entries()) {
      if (trigger.type !== 'event' || trigger.event !== envelope.name) continue;
      if (!matchesFilter(envelope.payload, trigger.filter)) continue;
      filtered = true;
      if (trigger.onlyWhen === undefined) return index;
      const found = this.#catalog.triggers.find((t) => t.id === trigger.event);
      if (found === undefined) continue;
      const roots = eventRoots(found, envelope.payload).roots;
      if (this.#onlyWhen(flow, trigger.onlyWhen, roots)) return index;
    }
    if (filtered) this.#skipped(flow.id);
    return -1;
  }

  #onlyWhen(flow: Flow, condition: Condition, roots: ReadonlyMap<string, unknown>): boolean {
    const result = checkOnlyWhen(condition, roots, this.#variables);
    if (result.passed) return true;
    if ('error' in result) {
      const now = this.#now();
      const last = this.#unreadable.get(flow.id);
      if (last === undefined || now - last >= UNREADABLE_WARN_MS) {
        this.#unreadable.set(flow.id, now);
        this.#logger.warn('Flow trigger check could not be read', {
          flow: flow.id,
          name: flow.name,
          error: result.error,
        });
      }
    }
    return false;
  }

  #skipped(flowId: string): void {
    const day = startOfDay(this.#now());
    const known = this.#skips.get(flowId);
    this.#skips.set(flowId, { day, count: known?.day === day ? known.count + 1 : 1 });
    // The flow list shows "skipped today".
    this.#throttledChanged();
  }

  /** Events skipped today by a trigger's "Only when" (since the core started). */
  skippedToday(flowId: string): number {
    const known = this.#skips.get(flowId);
    return known?.day === startOfDay(this.#now()) ? known.count : 0;
  }

  /**
   * Variable writes and skipped events (a chat flood can write per viewer, or be skipped) reach
   * the panel at most once a second.
   */
  #throttledChanged(): void {
    if (this.#variableTimer !== undefined) {
      this.#variablePending = true;
      return;
    }
    this.#changed();
    const tick = () => {
      if (!this.#variablePending) {
        this.#variableTimer = undefined;
        return;
      }
      this.#variablePending = false;
      this.#changed();
      this.#variableTimer = setTimeout(tick, VARIABLE_NOTIFY_MS);
    };
    this.#variableTimer = setTimeout(tick, VARIABLE_NOTIFY_MS);
  }

  #onVariable(change: VariableChange): void {
    const roots = new Map<string, unknown>([
      ['change', { value: change.value, previous: change.previous }],
      ...(change.viewer === undefined ? [] : [['user', change.viewer] as const]),
    ]);
    const flows = this.#enabled.flatMap((stored) => {
      let filtered = false;
      for (const [entry, trigger] of stored.flow.triggers.entries()) {
        if (trigger.type !== 'variable' || trigger.variable !== change.variableId) continue;
        filtered = true;
        if (trigger.onlyWhen === undefined || this.#onlyWhen(stored.flow, trigger.onlyWhen, roots))
          return [{ stored, entry }];
      }
      if (filtered) this.#skipped(stored.flow.id);
      return [];
    });
    if (flows.length === 0) return;
    // A core envelope, so variable ping-pong between flows also ends at the depth limit.
    const envelope: EventEnvelope = {
      id: this.#ulid(),
      name: 'flows.variableChanged',
      payload: change,
      source: 'core',
      timestamp: this.#now(),
      depth: this.#kernel.causationDepth() + 1,
    };
    for (const { stored, entry } of flows) {
      if (envelope.depth >= this.#limits.maxDepth) {
        this.#logger.warn('Flow run not started: the trigger is at the causation depth limit', {
          flow: stored.flow.id,
          event: envelope.name,
          depth: envelope.depth,
        });
        continue;
      }
      this.#trigger(stored.flow, { kind: 'variable', entry, envelope, change });
    }
  }

  #resetOnLive(): void {
    for (const variable of this.#variables.list()) {
      if (variable.resetOnLive) this.#variables.resetAll(variable.id);
    }
  }

  /**
   * One timer per schedule entry, keyed `<flowId>#<index>`. Keeps the timers of unchanged
   * schedules, so saving one flow doesn't restart the others.
   */
  #armSchedules(): void {
    const wanted = new Map<string, number>();
    if (!this.#stopped) {
      for (const stored of this.#enabled) {
        stored.flow.triggers.forEach((trigger, index) => {
          if (trigger.type === 'schedule')
            wanted.set(`${stored.flow.id}#${String(index)}`, trigger.everyMinutes);
        });
      }
    }
    for (const [key, armed] of this.#schedules) {
      if (wanted.get(key) === armed.minutes) continue;
      clearInterval(armed.timer);
      this.#schedules.delete(key);
    }
    for (const [key, minutes] of wanted) {
      if (this.#schedules.has(key)) continue;
      const hash = key.lastIndexOf('#');
      const flowId = key.slice(0, hash);
      const entry = Number(key.slice(hash + 1));
      const timer = setInterval(() => {
        void this.#tick(flowId, entry);
      }, minutes * 60_000);
      timer.unref();
      this.#schedules.set(key, { timer, minutes });
    }
  }

  async #tick(flowId: string, entry: number): Promise<void> {
    const stored = this.#enabled.find((s) => s.flow.id === flowId);
    const trigger = stored?.flow.triggers[entry];
    if (stored === undefined || trigger?.type !== 'schedule') return;
    if (trigger.onlyWhileLive && !(await this.#anyLive(stored.flow))) return;
    this.#trigger(stored.flow, { kind: 'schedule', entry });
  }

  /** Whether a show runs (also in its grace period); false when the stream plugin isn't running. */
  async #anyLive(flow: Flow): Promise<boolean> {
    try {
      const show = await this.#kernel.callAsCore(STREAM_SHOW, undefined, {
        actor: { kind: 'flow', flowId: flow.id, name: flow.name },
        via: { kind: 'flow', flowId: flow.id, name: flow.name, runId: 'schedule' },
      });
      return show !== null && show !== undefined;
    } catch {
      return false;
    }
  }

  /** Starts a run now, queues it ("one run at a time") or drops it (flood cap, full queue). */
  #trigger(flow: Flow, input: TriggerInput): void {
    const active = this.#active.get(flow.id) ?? 0;
    if (flow.oneAtATime && active > 0) {
      const queue = this.#queues.get(flow.id) ?? [];
      if (queue.length >= this.#limits.maxQueue) {
        this.#logger.warn('Dropped flow run: the queue is full', {
          flow: flow.id,
          name: flow.name,
        });
        return;
      }
      queue.push({ flowId: flow.id, input });
      this.#queues.set(flow.id, queue);
      return;
    }
    if (active >= this.#limits.maxConcurrent) {
      this.#logger.warn('Dropped flow run: too many at once', { flow: flow.id, name: flow.name });
      return;
    }
    this.#begin(flow, input);
  }

  #begin(flow: Flow, input: TriggerInput, wouldSkip?: string): { runId: string } {
    const runId = this.#ulid();
    this.#active.set(flow.id, (this.#active.get(flow.id) ?? 0) + 1);
    const promise = outsidePlugin(() =>
      outsideActor(() => this.#run(flow, input, runId, wouldSkip)),
    )
      .catch((error: unknown) => {
        this.#logger.error('Flow run failed in the engine', {
          flow: flow.id,
          run: runId,
          error: errorMessage(error),
        });
      })
      .finally(() => {
        this.#running.delete(promise);
        this.#active.set(flow.id, (this.#active.get(flow.id) ?? 1) - 1);
        this.#next(flow.id);
      });
    this.#running.add(promise);
    return { runId };
  }

  #next(flowId: string): void {
    if (this.#stopped) return;
    const queued = this.#queues.get(flowId)?.shift();
    if (queued === undefined) return;
    // The current version of the flow: it may have been edited while the trigger waited.
    const stored = this.#flows.get(flowId);
    if (stored?.enabled !== true) {
      this.#queues.delete(flowId);
      return;
    }
    this.#begin(stored.flow, queued.input);
  }

  async #run(
    flow: Flow,
    input: TriggerInput,
    runId: string,
    wouldSkip: string | undefined,
  ): Promise<void> {
    // Let the trigger's emitter finish first; runs never execute inside its call.
    await Promise.resolve();
    const allFlows = this.#flows.list().map((stored) => stored.flow);
    const variables: readonly Variable[] = this.#variables.list();
    const { roots, rootTypes } = triggerRoots(flow, input, {
      catalog: this.#catalog,
      flows: allFlows,
      variables,
    });
    const user = roots.get('user');
    const actor: Actor =
      input.kind === 'manual' || input.kind === 'test'
        ? input.actor
        : user !== undefined
          ? { kind: 'viewer', viewer: user as Extract<Actor, { kind: 'viewer' }>['viewer'] }
          : { kind: 'flow', flowId: flow.id, name: flow.name };
    const via: Via = { kind: 'flow', flowId: flow.id, name: flow.name, runId };
    const startedAt = this.#now();
    this.#runs.start({
      id: runId,
      flowId: flow.id,
      startedAt,
      test: input.kind === 'test',
      actor: describeActor(actor),
    });
    this.#announce(runId);
    const controller = new AbortController();
    this.#controllers.add(controller);
    const deadline = setTimeout(() => {
      controller.abort();
    }, this.#limits.maxRunMs);
    deadline.unref();
    try {
      const scope = createScope({
        catalog: this.#catalog,
        roots,
        rootTypes,
        variables: this.#variables,
        call: (name, callInput) => this.#kernel.callAsCore(name, callInput, { actor, via }),
        ...(this.#timeZone === undefined ? {} : { timeZone: this.#timeZone() }),
      });
      const execute = () =>
        executeFlow(flow, scope, {
          signal: controller.signal,
          limits: this.#limits,
          subflows: (id) => this.#flows.get(id)?.flow,
          depth: 0,
          now: this.#now,
          sleep: this.#sleep,
        });
      const envelope =
        input.kind === 'event' || input.kind === 'variable' ? input.envelope : undefined;
      const result = await (envelope === undefined
        ? execute()
        : this.#kernel.withCause(envelope, execute));
      // Cut off by a shutdown: the row was already marked interrupted.
      if (this.#stopped) return;
      this.#runs.finish(runId, {
        status: result.status,
        summary: result.summary,
        record: {
          flow,
          trigger: truncate(Object.fromEntries(roots)),
          actor,
          ...(wouldSkip === undefined ? {} : { wouldSkip }),
          ...result.record,
        },
      });
      this.#prune();
      this.#announce(runId);
    } catch (error) {
      // Never leave the row "running": end it as an error, as far as the store lets us.
      if (this.#stopped) throw error;
      this.#logger.error('Flow run failed in the engine', {
        flow: flow.id,
        run: runId,
        error: errorMessage(error),
      });
      try {
        this.#runs.finish(runId, {
          status: 'error',
          summary: `Error: ${errorMessage(error)}`,
          record: { flow, actor },
        });
        this.#announce(runId);
      } catch (inner) {
        this.#logger.error('Recording a failed flow run failed', {
          run: runId,
          error: errorMessage(inner),
        });
      }
    } finally {
      clearTimeout(deadline);
      this.#controllers.delete(controller);
    }
  }

  #announce(runId: string): void {
    const run = this.#runs.get(runId);
    if (run === undefined) return;
    const summary: RunSummary = {
      id: run.id,
      flowId: run.flowId,
      status: run.status,
      test: run.test,
      startedAt: run.startedAt,
      ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
      summary: run.summary,
      actor: run.actor,
    };
    for (const listener of [...this.#runListeners]) listener(summary);
  }

  #prune(): void {
    this.#runs.prune({ perFlow: this.#limits.keepRunsPerFlow, maxAgeMs: this.#limits.keepRunsMs });
  }
}
