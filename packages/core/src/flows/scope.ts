/** What a run can read: its roots (trigger values or subflow inputs), step outputs, variables. */
import {
  userType,
  type Catalog,
  type CatalogTrigger,
  type FlowType,
  type Roots,
} from '@petalbot/flows';
import type { PlatformUser, Source, Viewer } from '@petalbot/sdk';
import type { VariableStore } from './variable-store.ts';

export interface RunScope {
  readonly catalog: Catalog;
  readonly roots: ReadonlyMap<string, unknown>;
  /** The types of the roots, for default bindings. */
  readonly rootTypes: Roots;
  /** Step outputs (and loop items) by block id, as they were when the step ran. */
  readonly steps: Map<string, Readonly<Record<string, unknown>>>;
  /** Calls a flow-marked query (plugin values). */
  readonly call: (name: string, input: unknown) => Promise<unknown>;
  readonly variables: VariableStore;
  /** The instance's time zone for showing times; the server's when missing. */
  readonly timeZone?: string;
}

interface ScopeBase {
  readonly catalog: Catalog;
  readonly call: (name: string, input: unknown) => Promise<unknown>;
  readonly variables: VariableStore;
  readonly timeZone?: string;
}

export type ScopeOptions = ScopeBase &
  (
    | { readonly trigger: CatalogTrigger; readonly payload: unknown }
    | { readonly roots: ReadonlyMap<string, unknown>; readonly rootTypes: Roots }
  );

export function toViewer(user: PlatformUser, source: Source): Viewer {
  return { ...user, platform: source.platform, connection: source.connection };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Adds platform and connection to every user the payload type marks as a viewer. */
export function withViewers(value: unknown, type: FlowType, source: Source): unknown {
  if (type.kind === 'viewer' && isRecord(value))
    return toViewer(value as unknown as PlatformUser, source);
  if (type.kind === 'list' && Array.isArray(value))
    return value.map((item) => withViewers(item, type.of, source));
  if (type.kind === 'object' && isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => {
        const fieldType = Object.hasOwn(type.fields, key) ? type.fields[key]?.type : undefined;
        return [key, fieldType === undefined ? field : withViewers(field, fieldType, source)];
      }),
    );
  }
  return value;
}

/** The roots of an event trigger: `<root>`, plus `user` and `connection` when it has them. */
export function eventRoots(
  trigger: CatalogTrigger,
  payload: unknown,
): { roots: Map<string, unknown>; rootTypes: Roots } {
  const source =
    isRecord(payload) && isRecord(payload.source)
      ? (payload.source as unknown as Source)
      : undefined;
  const converted = source === undefined ? payload : withViewers(payload, trigger.payload, source);
  const roots = new Map<string, unknown>([[trigger.root, converted]]);
  const types = new Map<string, FlowType>([[trigger.root, trigger.payload]]);
  if (trigger.hasUser && isRecord(converted) && converted.user !== undefined) {
    roots.set('user', converted.user);
    types.set('user', userType(trigger.payload));
  }
  if (trigger.hasConnection && source !== undefined) {
    roots.set('connection', source.connection);
    types.set('connection', { kind: 'connection' });
  }
  return {
    roots,
    rootTypes: {
      types,
      optional: new Set(),
      payload: { root: trigger.root, type: trigger.payload },
    },
  };
}

export function createScope(options: ScopeOptions): RunScope {
  const { roots, rootTypes } =
    'trigger' in options ? eventRoots(options.trigger, options.payload) : options;
  return {
    catalog: options.catalog,
    roots,
    rootTypes,
    steps: new Map(),
    call: options.call,
    variables: options.variables,
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
  };
}

/** A subflow's scope: its own roots, nothing of the caller's values. */
export function childScope(
  parent: RunScope,
  roots: ReadonlyMap<string, unknown>,
  rootTypes: Roots,
): RunScope {
  return { ...parent, roots, rootTypes, steps: new Map() };
}
