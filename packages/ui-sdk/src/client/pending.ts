import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { isFailure } from '../failure.ts';
import { createStore, useStore, type Store } from '../store.ts';
import type { ClientError } from './errors.ts';

export type PendingStatus = 'pending' | 'done' | 'failed';

/** One call of a mutation made in this tab, as `usePending()` lists it. */
export interface PendingCall<In, Out> {
  /** Local id, stable for React keys. */
  readonly id: string;
  readonly input: In;
  /** `Date.now()` when `mutate()` was called. */
  readonly startedAt: number;
  /** `failed`: the call was rejected or answered a Result failure. */
  readonly status: PendingStatus;
  /** Still pending after 1000 ms. */
  readonly slow: boolean;
  /** The answer, a returned Result failure included. */
  readonly output?: Out;
  /** Set when the call was rejected. */
  readonly error?: ClientError;
}

type AnyCall = PendingCall<unknown, unknown>;
type Calls = Readonly<Record<string, readonly AnyCall[]>>;

export const PENDING_LIMITS = { slowAfterMs: 1000, keepDoneMs: 60_000, maxFailed: 50 } as const;

const EMPTY: readonly AnyCall[] = Object.freeze([]);

/** One store per QueryClient, i.e. per tab (tests get a fresh one per render). */
const stores = new WeakMap<QueryClient, Store<Calls>>();
let nextId = 1;

function storeOf(queryClient: QueryClient): Store<Calls> {
  let store = stores.get(queryClient);
  if (!store) {
    store = createStore<Calls>({});
    stores.set(queryClient, store);
  }
  return store;
}

/** Starts tracking one call of `name`; the caller reports how it ended. */
export function trackCall(
  queryClient: QueryClient,
  name: string,
  input: unknown,
): { answered(output: unknown): void; rejected(error: ClientError): void } {
  const store = storeOf(queryClient);
  const id = `pending-${String(nextId++)}`;
  const list = (): readonly AnyCall[] => store.get()[name] ?? EMPTY;
  const write = (calls: readonly AnyCall[]): void => {
    store.set({ [name]: calls });
  };
  const patch = (change: (call: AnyCall) => AnyCall): void => {
    write(list().map((call) => (call.id === id ? change(call) : call)));
  };
  /** Drops the oldest failed calls beyond the limit. */
  const trim = (): void => {
    const failed = list().filter((call) => call.status === 'failed');
    const excess = new Set(
      failed.slice(0, Math.max(0, failed.length - PENDING_LIMITS.maxFailed)).map((call) => call.id),
    );
    if (excess.size > 0) write(list().filter((call) => !excess.has(call.id)));
  };
  write([...list(), { id, input, startedAt: Date.now(), status: 'pending', slow: false }]);
  const slow = setTimeout(() => {
    patch((call) => ({ ...call, slow: true }));
  }, PENDING_LIMITS.slowAfterMs);
  return {
    answered(output) {
      clearTimeout(slow);
      const failed = isFailure(output);
      patch((call) => ({ ...call, status: failed ? 'failed' : 'done', slow: false, output }));
      if (failed) {
        trim();
        return;
      }
      setTimeout(() => {
        write(list().filter((call) => call.id !== id));
      }, PENDING_LIMITS.keepDoneMs);
    },
    rejected(error) {
      clearTimeout(slow);
      patch((call) => ({ ...call, status: 'failed', slow: false, error }));
      trim();
    },
  };
}

/** This tab's tracked calls of `name`, oldest first. */
export function usePendingCalls(name: string): readonly AnyCall[] {
  const queryClient = useQueryClient();
  return useStore(storeOf(queryClient), (calls) => calls[name] ?? EMPTY);
}
