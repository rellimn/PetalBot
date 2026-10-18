/** What starts a run, and the values it brings (its roots). */
import {
  TRIGGER_ROOT,
  rootsOf,
  triggerEventId,
  type Catalog,
  type Flow,
  type FlowContext,
  type Roots,
  type Variable,
} from '@petalbot/flows';
import type { Actor, EventEnvelope } from '@petalbot/sdk';
import { eventRoots } from './scope.ts';
import type { VariableChange } from './variable-store.ts';

/** What started a run; `entry` is the 0-based position of the trigger in the flow's list. */
export type TriggerInput =
  | { readonly kind: 'event'; readonly entry: number; readonly envelope: EventEnvelope }
  | {
      readonly kind: 'variable';
      readonly entry: number;
      readonly envelope: EventEnvelope;
      readonly change: VariableChange;
    }
  | { readonly kind: 'schedule'; readonly entry: number }
  | { readonly kind: 'manual'; readonly entry: number; readonly actor: Actor }
  | {
      readonly kind: 'test';
      readonly entry: number;
      readonly actor: Actor;
      /** Trigger values: an event payload, or `{ value, previous, user? }` for variables. */
      readonly values: unknown;
    };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => deepEqual(a[key], b[key]));
  }
  return false;
}

/** Whether an event payload matches every fixed filter value. */
export function matchesFilter(
  payload: unknown,
  filter: Readonly<Record<string, unknown>>,
): boolean {
  return Object.entries(filter).every(
    ([key, expected]) => isRecord(payload) && deepEqual(payload[key], expected),
  );
}

/** The roots a run starts with: the values of the trigger that fired, and `trigger`. */
export function triggerRoots(
  flow: Flow,
  input: TriggerInput,
  context: {
    readonly catalog: Catalog;
    readonly flows: readonly Flow[];
    readonly variables: readonly Variable[];
  },
): { roots: Map<string, unknown>; rootTypes: Roots } {
  const flowContext: FlowContext = context;
  const rootTypes = rootsOf(flow, flowContext);
  const trigger = flow.triggers[input.entry];
  const roots = new Map<string, unknown>();
  // A subflow on its own (a test run): its inputs are its roots.
  if (flow.kind === 'subflow') {
    if (input.kind === 'test' && isRecord(input.values)) {
      for (const [name, value] of Object.entries(input.values)) roots.set(name, value);
    }
    return { roots, rootTypes };
  }
  const payload =
    input.kind === 'event'
      ? input.envelope.payload
      : input.kind === 'test'
        ? input.values
        : undefined;
  if (trigger?.type === 'event' && payload !== undefined) {
    const found = context.catalog.triggers.find((t) => t.id === trigger.event);
    if (found !== undefined) {
      for (const [name, value] of eventRoots(found, payload).roots) roots.set(name, value);
    }
  }
  if (trigger?.type === 'variable') {
    const change: Record<string, unknown> =
      input.kind === 'variable'
        ? { value: input.change.value, previous: input.change.previous, user: input.change.viewer }
        : input.kind === 'test' && isRecord(input.values)
          ? input.values
          : {};
    roots.set('change', { value: change.value, previous: change.previous });
    if (change.user !== undefined) roots.set('user', change.user);
  }
  if (trigger !== undefined) {
    roots.set(TRIGGER_ROOT, { event: triggerEventId(trigger), entry: input.entry + 1 });
  }
  return { roots, rootTypes };
}
