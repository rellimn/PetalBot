import { AsyncLocalStorage } from 'node:async_hooks';
import { monotonicFactory } from 'ulid';
import { AccessError, type EventEnvelope, type Logger, type MaybePromise } from '@petalbot/sdk';
import { currentActor, outsideActor, runAsActor, type ActorContext } from './actor-scope.ts';
import type { ContractRegistry } from './contract-registry.ts';
import { once } from './disposer-scope.ts';
import { Lanes } from './lanes.ts';
import { errorMessage } from './names.ts';
import { outsidePlugin, runInPlugin } from './plugin-scope.ts';
import { parseOrThrow } from './validate.ts';

/** Runtime shape of {@link EventHandler}; payloads are validated against the contract. */
export type RawEventHandler = (event: EventEnvelope) => MaybePromise<void>;
export type EventTap = (event: EventEnvelope) => void;

/** Delivers a subscription's events side by side: in order per lane, at most `max` at once. */
export interface LaneOptions {
  readonly of: (event: EventEnvelope) => string;
  readonly max: number;
}

export interface SubscribeOptions {
  readonly lanes?: LaneOptions;
}

interface Subscription {
  readonly pluginId: string;
  readonly name: string;
  readonly handler: RawEventHandler;
  readonly queue: EventEnvelope[];
  /** Set for laned delivery: the lanes and how an event picks one. */
  readonly lanes?: { readonly runner: Lanes; readonly of: LaneOptions['of'] };
  draining: boolean;
  active: boolean;
}

/** A core-internal FIFO delivery queue (provider pushes). */
export interface Channel<T> {
  push(item: T): void;
  dispose(): void;
}

interface Queued<T> {
  readonly item: T;
  readonly cause: EventEnvelope | undefined;
  readonly actor: ActorContext | undefined;
}

export interface EventBusOptions {
  readonly contracts: ContractRegistry;
  readonly logger: Logger;
  /** Emits deeper than this causation depth are dropped. Default 16. */
  readonly maxDepth?: number;
  /** Called after a handler failed (already logged). */
  readonly onHandlerError?: (pluginId: string, error: unknown) => void;
}

/** Runs `fn` as the envelope's actor, or with no actor when the event had none. */
function withActorOf<T>(envelope: EventEnvelope, fn: () => T): T {
  if (envelope.actor === undefined) return outsideActor(fn);
  const context = envelope.via
    ? { actor: envelope.actor, via: envelope.via }
    : { actor: envelope.actor };
  return runAsActor(context, fn);
}

export class EventBus {
  readonly #contracts: ContractRegistry;
  readonly #logger: Logger;
  readonly #maxDepth: number;
  readonly #onHandlerError: ((pluginId: string, error: unknown) => void) | undefined;
  readonly #ulid = monotonicFactory();
  readonly #causation = new AsyncLocalStorage<EventEnvelope>();
  readonly #subscriptions = new Map<string, Set<Subscription>>();
  readonly #taps = new Set<EventTap>();
  #pending = 0;
  #idleWaiters: (() => void)[] = [];

  constructor(options: EventBusOptions) {
    this.#contracts = options.contracts;
    this.#logger = options.logger;
    this.#maxDepth = options.maxDepth ?? 16;
    this.#onHandlerError = options.onHandlerError;
  }

  /** Subscribes `pluginId` to `name`. The returned disposer is idempotent. */
  subscribe(
    pluginId: string,
    name: string,
    handler: RawEventHandler,
    options: SubscribeOptions = {},
  ): () => void {
    const subscription: Subscription = {
      pluginId,
      name,
      handler,
      queue: [],
      ...(options.lanes
        ? { lanes: { runner: new Lanes({ max: options.lanes.max }), of: options.lanes.of } }
        : {}),
      draining: false,
      active: true,
    };
    let set = this.#subscriptions.get(name);
    if (!set) {
      set = new Set();
      this.#subscriptions.set(name, set);
    }
    set.add(subscription);
    return once(() => {
      subscription.active = false;
      this.#settle(subscription.queue.length);
      subscription.queue.length = 0;
      set.delete(subscription);
    });
  }

  /** Validates and publishes an event owned by `source`. Handlers run asynchronously. */
  emit(source: string, name: string, payload: unknown): void {
    const event = this.#contracts.event(name);
    if (!event) throw new AccessError(`Unknown event "${name}"`);
    if (event.owner !== source) {
      throw new AccessError(`Plugin "${source}" cannot emit "${name}" (owned by "${event.owner}")`);
    }
    const data = parseOrThrow(event.def.schema, payload, `payload of "${name}"`);
    const parent = this.#causation.getStore();
    const depth = parent ? parent.depth + 1 : 0;
    if (depth > this.#maxDepth) {
      this.#logger.warn('Dropped event: causation depth exceeded', {
        event: name,
        source,
        depth,
        causedBy: parent?.id,
      });
      return;
    }
    const acting = currentActor();
    const envelope: EventEnvelope = {
      id: this.#ulid(),
      name,
      payload: data,
      source,
      timestamp: Date.now(),
      depth,
      ...(parent ? { causedBy: parent.id } : {}),
      ...(acting ? { actor: acting.actor } : {}),
      ...(acting?.via ? { via: acting.via } : {}),
    };
    for (const tap of this.#taps) {
      try {
        tap(envelope);
      } catch (error) {
        this.#logger.error('Event tap failed', { error: errorMessage(error) });
      }
    }
    for (const subscription of this.#subscriptions.get(name) ?? []) {
      subscription.queue.push(envelope);
      this.#pending += 1;
      if (!subscription.draining) {
        subscription.draining = true;
        // The drain loop is core code: it must not inherit the emitter's plugin scope.
        outsidePlugin(() => {
          queueMicrotask(() => void this.#drain(subscription));
        });
      }
    }
  }

  /**
   * Core-internal: a FIFO queue whose items run `handler` as `pluginId`, with the causation and
   * actor of the code that pushed them. Items count for `idle()`; a throwing handler is logged
   * and reported like an event handler. `dispose` drops queued items.
   */
  channel<T>(
    pluginId: string,
    label: string,
    handler: (item: T) => MaybePromise<void>,
  ): Channel<T> {
    const queue: Queued<T>[] = [];
    let draining = false;
    let active = true;
    const drain = async (): Promise<void> => {
      while (active) {
        const entry = queue.shift();
        if (!entry) break;
        try {
          await runInPlugin(pluginId, () =>
            this.#withCause(entry.cause, () =>
              entry.actor
                ? runAsActor(entry.actor, () => handler(entry.item))
                : outsideActor(() => handler(entry.item)),
            ),
          );
        } catch (error) {
          this.#logger.error('Inbound handler failed', {
            plugin: pluginId,
            channel: label,
            error: errorMessage(error),
          });
          this.#onHandlerError?.(pluginId, error);
        }
        this.#settle(1);
      }
      draining = false;
    };
    return {
      push: (item) => {
        if (!active) return;
        queue.push({ item, cause: this.#causation.getStore(), actor: currentActor() });
        this.#pending += 1;
        if (!draining) {
          draining = true;
          outsidePlugin(() => {
            queueMicrotask(() => void drain());
          });
        }
      },
      dispose: once(() => {
        active = false;
        this.#settle(queue.length);
        queue.length = 0;
      }),
    };
  }

  #withCause<R>(cause: EventEnvelope | undefined, fn: () => R): R {
    return cause ? this.#causation.run(cause, fn) : this.#causation.exit(fn);
  }

  /** Core-internal: runs `fn` as if handling `envelope`, so its emits are caused by it. */
  withCause<T>(envelope: EventEnvelope, fn: () => T): T {
    return this.#causation.run(envelope, fn);
  }

  /** Causation depth of the running code; -1 outside any event. */
  depthOf(): number {
    return this.#causation.getStore()?.depth ?? -1;
  }

  /** Core-internal: observe every event (event log, inspector). */
  tap(fn: EventTap): () => void {
    this.#taps.add(fn);
    return once(() => this.#taps.delete(fn));
  }

  /** Resolves once every queued event has been handled, including events emitted meanwhile. */
  idle(): Promise<void> {
    if (this.#pending === 0) return Promise.resolve();
    return new Promise((resolve) => this.#idleWaiters.push(resolve));
  }

  /** Hands each queued event to its lane; it settles once its handler ran (or was dropped). */
  #dispatch(subscription: Subscription, lanes: NonNullable<Subscription['lanes']>): void {
    for (;;) {
      const envelope = subscription.queue.shift();
      if (!envelope) break;
      let lane = '';
      try {
        lane = runInPlugin(subscription.pluginId, () => lanes.of(envelope));
      } catch (error) {
        this.#logger.error('Event lane failed', {
          plugin: subscription.pluginId,
          event: envelope.name,
          error: errorMessage(error),
        });
      }
      lanes.runner.run(lane, async () => {
        if (subscription.active) await this.#deliver(subscription, envelope);
        this.#settle(1);
      });
    }
    subscription.draining = false;
  }

  async #deliver(subscription: Subscription, envelope: EventEnvelope): Promise<void> {
    try {
      await runInPlugin(subscription.pluginId, () =>
        this.#causation.run(envelope, () =>
          withActorOf(envelope, () => subscription.handler(envelope)),
        ),
      );
    } catch (error) {
      this.#logger.error('Event handler failed', {
        plugin: subscription.pluginId,
        event: envelope.name,
        envelope: envelope.id,
        error: errorMessage(error),
      });
      this.#onHandlerError?.(subscription.pluginId, error);
    }
  }

  async #drain(subscription: Subscription): Promise<void> {
    if (subscription.lanes) {
      this.#dispatch(subscription, subscription.lanes);
      return;
    }
    while (subscription.active) {
      const envelope = subscription.queue.shift();
      if (!envelope) break;
      await this.#deliver(subscription, envelope);
      this.#settle(1);
    }
    subscription.draining = false;
  }

  #settle(count: number): void {
    this.#pending -= count;
    if (this.#pending === 0) {
      const waiters = this.#idleWaiters;
      this.#idleWaiters = [];
      for (const resolve of waiters) resolve();
    }
  }
}
