import type { z } from 'zod';
import { choiceOf, createOf, type Choice } from './choice.ts';
import type { FlowGroup } from './flow-groups.ts';
import { failuresIn, type Failure, type FailureDefinition } from './result.ts';
import type { EventDefsOf, IsUnion, MergeMaps, RpcDefsOf } from './type-utils.ts';

export type Role = 'owner' | 'mod';
export type ClientKind = 'panel' | 'overlay';

/** Marks an event as a flow trigger (read by the flow engine). */
export interface EventFlowDef {
  readonly label: string;
  readonly description?: string;
  /** The sidebar group the editor's pickers list the trigger under (none: Miscellaneous). */
  readonly group?: FlowGroup;
  /** Top-level payload fields a flow can filter on; a `choice()` field gets a dropdown. */
  readonly filter?: readonly string[];
  /**
   * Payload field `at` holds values typed per value of filter field `by` (a command's arguments
   * per command): own query `rpc` (no input, output `TriggerFields`) lists them, read again
   * when own event `refreshOn` is emitted.
   */
  readonly fields?: {
    readonly by: string;
    readonly at: string;
    readonly rpc: string;
    readonly refreshOn?: string;
  };
}

/** Marks a mutation as a flow step, or a query as a flow value (read by the flow engine). */
export interface RpcFlowDef {
  readonly label: string;
  readonly description?: string;
  /** The sidebar group the editor's pickers list the block under (none: Miscellaneous). */
  readonly group?: FlowGroup;
  /** Mutations only: a `rate-limited` failure of the whole RPC means it changed nothing. */
  readonly retryable?: boolean;
  /** One input or output key whose value a run's result line shows for this step. */
  readonly summary?: string;
  /** Queries only: offered as a step whose outputs later steps use, instead of as a value. */
  readonly step?: true;
}

export interface EventDef<S extends z.ZodType = z.ZodType> {
  readonly schema: S;
  readonly expose?: readonly ClientKind[];
  readonly flow?: EventFlowDef;
}

export interface HookDef<S extends z.ZodType = z.ZodType> {
  readonly input: S;
  /** When true, a throwing or timed-out handler vetoes instead of being skipped. */
  readonly failClosed?: boolean;
}

/** What an RPC does: `query` only reads; `mutation` (the default) may change something. */
export type RpcKind = 'query' | 'mutation';

export interface RpcDef<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  /**
   * `query` for an RPC that only reads and is safe to repeat: clients may call it on mount, on
   * focus, on retry and after every event. Omit for a mutation.
   */
  readonly kind?: RpcKind;
  /** Omit for an RPC without input: callers pass nothing, and the input must be `undefined`. */
  readonly input?: I;
  readonly output: O;
  /**
   * `permission`: an own permission (its key) a mod needs besides `panel: 'mod'`; owners always
   * pass. Checked by the gateway before the handler runs.
   */
  readonly expose?: {
    readonly panel?: Role;
    readonly overlay?: boolean;
    readonly permission?: string;
  };
  /** How long callers wait by default (1 to 120000 ms; default 5000). A caller's option wins. */
  readonly timeoutMs?: number;
  readonly flow?: RpcFlowDef;
}

export interface ProviderMethodDef<
  I extends z.ZodType = z.ZodType,
  O extends z.ZodType = z.ZodType,
> {
  readonly input: I;
  readonly output: O;
  /** How long the slot owner waits for the provider (1 to 120000 ms; default 5000). */
  readonly timeoutMs?: number;
}

/** A dashboard widget. Its title, icon and component live in `definePanel`. */
export interface WidgetDef {
  /** Per-instance configuration, edited in the dashboard and validated when a preset is saved. */
  readonly config?: z.ZodObject;
}

/**
 * A secret the owner enters in the panel's Secrets card. It is a plain string and is not validated
 * beyond that: the platform rejects bad credentials itself.
 */
export interface UserSecretDef {
  readonly userSettable: true;
  /** Shown in the Secrets card. */
  readonly label: string;
  readonly description?: string;
  readonly schema?: never;
  /** One value per key (`keyed: choice(rpc)`) is specified but not built for user-settable secrets. */
  readonly keyed?: never;
}

/** A secret only the plugin reads and writes, e.g. OAuth tokens. */
export interface InternalSecretDef {
  readonly userSettable?: false;
  /** Default: a plain string. Any JSON-safe schema; the core stores the validated input as JSON. */
  readonly schema?: z.ZodType;
  /** One value per key, e.g. one token per account. Keys are 1 to 128 characters. */
  readonly keyed?: boolean;
  readonly label?: never;
  readonly description?: never;
}

export type SecretDef = UserSecretDef | InternalSecretDef;
export type SecretDefs = Readonly<Record<string, SecretDef>>;

/**
 * A provider slot: dependents register providers under a key; the owner calls their `methods`
 * and receives their `inbound` pushes. Every part is optional.
 */
export interface ProviderSlotDef {
  /** Schema of the keys providers register under, e.g. a connection id. */
  readonly key?: z.ZodType<string>;
  /** Metadata each provider registers with (and may update); required when declared. */
  readonly info?: z.ZodObject;
  /** Owner -> provider. Every method is optional for implementers. */
  readonly methods?: Readonly<Record<string, ProviderMethodDef>>;
  /** Provider -> owner: what providers push, by name. */
  readonly inbound?: Readonly<Record<string, z.ZodType>>;
}

/**
 * An overlay's scope and instance config. It lives in the contract because the server
 * enforces it but never runs the overlay's browser bundle.
 */
export interface OverlayDef {
  /** Contracts whose events and RPCs the overlay uses besides the own contract. */
  readonly dependencies?: readonly ContractShape[];
  /** Per-instance configuration, validated when an instance is created or updated. */
  readonly config: z.ZodObject;
  /** Qualified event names the overlay may subscribe to. Each must be exposed to `overlay`. */
  readonly events: readonly string[];
  /** Qualified RPC names the overlay may call. Each must have `expose.overlay: true`. */
  readonly rpc: readonly string[];
}

/**
 * Something owners may allow mods to do, shown on the panel's Permissions page. Mods have it
 * unless an owner turns it off; a `dangerous` one is off for mods until an owner turns it on.
 */
export interface PermissionDef {
  /** Up to 60 characters, e.g. `Edit commands`. */
  readonly label: string;
  /** One line, up to 200 characters; for a dangerous permission, why it is dangerous. */
  readonly description: string;
  readonly dangerous?: boolean;
  /** The card it is shown in (up to 40 characters); default: the plugin's own card. */
  readonly group?: string;
}

export interface ContractShape {
  readonly id: string;
  readonly version: string;
  /** Settings schema. Give every field a default so a fresh install can start. */
  readonly settings?: z.ZodObject;
  /** Credentials, encrypted at rest. Names follow the member-name rule. */
  readonly secrets?: SecretDefs;
  readonly events?: Readonly<Record<string, EventDef>>;
  readonly hooks?: Readonly<Record<string, HookDef>>;
  readonly rpc?: Readonly<Record<string, RpcDef>>;
  readonly providers?: Readonly<Record<string, ProviderSlotDef>>;
  readonly widgets?: Readonly<Record<string, WidgetDef>>;
  readonly overlays?: Readonly<Record<string, OverlayDef>>;
  /** What owners may allow mods to do. Keys follow the member-name rule (own namespace). */
  readonly permissions?: Readonly<Record<string, PermissionDef>>;
}

/** Qualified permission names of `C`: `<id>.<key>`. */
export type PermissionNames<C extends ContractShape> = C extends {
  id: infer Id extends string;
  permissions: infer P;
}
  ? `${Id}.${keyof P & string}`
  : never;

type PermissionKeys<C> = C extends { permissions: infer P } ? keyof P & string : never;
type ExposedPermissions<C> = C extends { rpc: infer R }
  ? {
      [K in keyof R]: R[K] extends { expose: { permission: infer N extends string } } ? N : never;
    }[keyof R]
  : never;

/** Fails `defineContract` when an `expose.permission` is not one of the own permissions. */
export type CheckPermissions<C extends ContractShape> = [
  Exclude<ExposedPermissions<C>, PermissionKeys<C>>,
] extends [never]
  ? unknown
  : {
      readonly 'expose.permission must name an own permission': Exclude<
        ExposedPermissions<C>,
        PermissionKeys<C>
      >;
    };

type OverlayDepsOf<O> = O extends { dependencies: infer D extends readonly ContractShape[] }
  ? D[number]
  : never;
type EventsOf<Own extends ContractShape, Dep extends ContractShape> = MergeMaps<
  EventDefsOf<Own | Dep>
>;
type RpcOf<Own extends ContractShape, Dep extends ContractShape> = MergeMaps<RpcDefsOf<Own | Dep>>;

/** Qualified names of events from `Own` and `Dep` that are exposed to overlays. */
export type OverlayEventNames<Own extends ContractShape, Dep extends ContractShape> = {
  [K in keyof EventsOf<Own, Dep> & string]: EventsOf<Own, Dep>[K] extends {
    expose: readonly (infer E extends ClientKind)[];
  }
    ? 'overlay' extends E
      ? K
      : never
    : never;
}[keyof EventsOf<Own, Dep> & string];

/** Qualified names of RPCs from `Own` and `Dep` with `expose.overlay: true`. */
export type OverlayRpcNames<Own extends ContractShape, Dep extends ContractShape> = {
  [K in keyof RpcOf<Own, Dep> & string]: RpcOf<Own, Dep>[K] extends { expose: { overlay: true } }
    ? K
    : never;
}[keyof RpcOf<Own, Dep> & string];

/** Restricts each overlay's `events` and `rpc` to exposed names of the own contract and its dependencies. */
export type CheckOverlays<C extends ContractShape> = C extends {
  overlays: infer O extends Readonly<Record<string, OverlayDef>>;
}
  ? {
      readonly overlays: {
        readonly [K in keyof O]: {
          readonly events: readonly OverlayEventNames<C, OverlayDepsOf<O[K]>>[];
          readonly rpc: readonly OverlayRpcNames<C, OverlayDepsOf<O[K]>>[];
        };
      };
    }
  : unknown;

type UnwrapField<S> =
  S extends z.ZodDefault<infer I>
    ? UnwrapField<I>
    : S extends z.ZodOptional<infer I>
      ? UnwrapField<I>
      : S extends z.ZodNullable<infer I>
        ? UnwrapField<I>
        : S;
/** RPC names of the `choice()` fields of one form schema (distributes over unions). */
type ChoicesIn<O> =
  O extends z.ZodObject<infer Shape>
    ? { [K in keyof Shape]: UnwrapField<Shape[K]> extends Choice<infer N> ? N : never }[keyof Shape]
    : never;
type ConfigOf<D> = D extends { config: infer O } ? O : never;
type UsedChoices<C> =
  | (C extends { settings: infer S } ? ChoicesIn<S> : never)
  | (C extends { widgets: infer W } ? ChoicesIn<ConfigOf<W[keyof W]>> : never)
  | (C extends { overlays: infer O } ? ChoicesIn<ConfigOf<O[keyof O]>> : never);
/** Own RPCs a `choice()` may name: queries without input, output `Choices`, `expose.panel`. */
type ChoiceRpcs<C> = C extends { id: infer Id extends string; rpc: infer R }
  ? {
      [K in keyof R & string]: R[K] extends { input: z.ZodType }
        ? never
        : R[K] extends {
              kind: 'query';
              output: infer Out extends z.ZodType;
              expose: { panel: Role };
            }
          ? z.output<Out> extends readonly { value: string; label: string }[]
            ? `${Id}.${K}`
            : never
          : never;
    }[keyof R & string]
  : never;

/** Fails `defineContract` when a `choice()` names an RPC it may not use. */
export type CheckChoices<C extends ContractShape> = [
  Exclude<UsedChoices<C>, ChoiceRpcs<C>>,
] extends [never]
  ? unknown
  : {
      readonly 'choice() needs an own query RPC without input, with output Choices and expose.panel': Exclude<
        UsedChoices<C>,
        ChoiceRpcs<C>
      >;
    };

type SlotMethodsOf<S> = S extends { methods: infer M } ? M : never;
type OutputOf<D> = D extends { output: infer O extends z.ZodType } ? z.output<O> : never;
type ValuesOf<M> = M[keyof M];
/** Failures that RPCs and provider methods return directly (nested ones are checked at runtime). */
type ContractFailures<C> = Extract<
  | (C extends { rpc: infer R } ? OutputOf<ValuesOf<R>> : never)
  | (C extends { providers: infer P } ? OutputOf<ValuesOf<SlotMethodsOf<ValuesOf<P>>>> : never),
  Failure
>;
type DuplicateCodes<F extends Failure> = {
  [K in F['error']['code']]: IsUnion<Extract<F, { error: { code: K } }>> extends true ? K : never;
}[F['error']['code']];
/** Fails `defineContract` when two different failures share a code. */
export type CheckFailureCodes<C extends ContractShape> = [
  DuplicateCodes<ContractFailures<C>>,
] extends [never]
  ? unknown
  : {
      readonly 'Failure codes must be unique per contract: define each failure once and reuse it': DuplicateCodes<
        ContractFailures<C>
      >;
    };

const ID_PATTERN = /^[a-z][a-z0-9-]*$/;
const MEMBER_PATTERN = /^[a-zA-Z][a-zA-Z0-9]*$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;
// A Set, not a comparison chain: TypeScript knows only these two values can occur, so
// `no-unnecessary-condition` rejects comparing against them one by one.
const RPC_KINDS: ReadonlySet<string> = new Set<RpcKind>(['query', 'mutation']);

/**
 * Declares a plugin's public surface. Keeps literal types so names autocomplete.
 * Throws like `checkContract`.
 */
export function defineContract<const C extends ContractShape>(
  contract: C & CheckOverlays<C> & CheckChoices<C> & CheckFailureCodes<C> & CheckPermissions<C>,
): C {
  checkContract(contract);
  return contract;
}

/**
 * The runtime checks of `defineContract`: throws on malformed ids, versions, member names, RPC
 * kinds, widget ids, overlay declarations, `choice()` fields and duplicate failure codes. The core runs them again when
 * it loads a plugin, because `definePlugin` accepts any object shaped like a contract.
 */
export function checkContract(shape: ContractShape): void {
  if (!ID_PATTERN.test(shape.id)) {
    throw new Error(`Invalid contract id "${shape.id}" (expected ${String(ID_PATTERN)})`);
  }
  if (!SEMVER_PATTERN.test(shape.version)) {
    throw new Error(`Invalid version "${shape.version}" in contract "${shape.id}"`);
  }
  const groups = [
    ['events', shape.events],
    ['hooks', shape.hooks],
    ['rpc', shape.rpc],
    ['providers', shape.providers],
  ] as const;
  const seen = new Map<string, string>();
  for (const [group, members] of groups) {
    for (const member of Object.keys(members ?? {})) {
      if (!MEMBER_PATTERN.test(member)) {
        throw new Error(`Invalid member name "${member}" in contract "${shape.id}"`);
      }
      const other = seen.get(member);
      if (other !== undefined) {
        throw new Error(
          `Member name "${member}" is used in both ${other} and ${group} of contract "${shape.id}"`,
        );
      }
      seen.set(member, group);
    }
  }
  for (const [member, def] of Object.entries(shape.events ?? {})) {
    if (def.flow !== undefined) checkEventFlow(shape, member, def);
  }
  for (const [member, def] of Object.entries(shape.rpc ?? {})) {
    checkTimeout(shape, `RPC "${member}"`, def.timeoutMs);
    if (def.flow !== undefined) checkRpcFlow(shape, member, def);
    if (def.kind !== undefined && !RPC_KINDS.has(def.kind)) {
      throw new Error(
        `Invalid kind "${def.kind}" of RPC "${member}" in contract "${shape.id}" (expected "query" or "mutation")`,
      );
    }
  }
  for (const [slot, def] of Object.entries(shape.providers ?? {})) checkSlot(shape, slot, def);
  for (const name of Object.keys(shape.widgets ?? {})) {
    if (!ID_PATTERN.test(name)) {
      throw new Error(
        `Invalid widget id "${name}" in contract "${shape.id}" (expected ${String(ID_PATTERN)})`,
      );
    }
  }
  checkSecrets(shape);
  for (const [name, overlay] of Object.entries(shape.overlays ?? {})) {
    checkOverlay(shape, name, overlay);
  }
  checkPermissions(shape);
  checkChoices(shape);
  checkChoiceCreates(shape);
  checkFailureCodes(shape);
}

function checkFlowLabel(where: string, label: unknown): void {
  if (typeof label !== 'string' || label.trim() === '') {
    throw new Error(`${where}: flow needs a label`);
  }
}

function checkEventFlow(contract: ContractShape, member: string, def: EventDef): void {
  const where = `Event "${member}" of contract "${contract.id}"`;
  checkFlowLabel(where, def.flow?.label);
  const filter = def.flow?.filter ?? [];
  checkTriggerFields(contract, where, def);
  if (filter.length === 0) return;
  const shape: unknown = (def.schema as { shape?: unknown }).shape;
  if (typeof shape !== 'object' || shape === null) {
    throw new Error(`${where}: a flow filter needs an object schema`);
  }
  const seen = new Set<string>();
  for (const field of filter) {
    if (seen.has(field)) throw new Error(`${where}: flow filter "${field}" is listed twice`);
    seen.add(field);
    if (!Object.hasOwn(shape, field)) {
      throw new Error(`${where}: flow filter "${field}" is not a top-level payload field`);
    }
  }
}

function checkTriggerFields(contract: ContractShape, where: string, def: EventDef): void {
  const fields = def.flow?.fields;
  if (fields === undefined) return;
  if (!(def.flow?.filter ?? []).includes(fields.by)) {
    throw new Error(`${where}: fields.by "${fields.by}" is not a filter field`);
  }
  const shape = (def.schema as { shape?: Readonly<Record<string, unknown>> }).shape ?? {};
  if (!Object.hasOwn(shape, fields.at)) {
    throw new Error(`${where}: fields.at "${fields.at}" is not a top-level payload field`);
  }
  const rpc = fields.rpc.startsWith(`${contract.id}.`)
    ? findMember([contract], fields.rpc, (c) => c.rpc)
    : undefined;
  if (rpc?.kind !== 'query' || rpc.input !== undefined) {
    throw new Error(`${where}: fields.rpc "${fields.rpc}" must name an own query without input`);
  }
  if (
    fields.refreshOn !== undefined &&
    (!fields.refreshOn.startsWith(`${contract.id}.`) ||
      findMember([contract], fields.refreshOn, (c) => c.events) === undefined)
  ) {
    throw new Error(`${where}: fields.refreshOn "${fields.refreshOn}" must name an own event`);
  }
}

function checkRpcFlow(contract: ContractShape, member: string, def: RpcDef): void {
  const where = `RPC "${member}" of contract "${contract.id}"`;
  checkFlowLabel(where, def.flow?.label);
  if (def.kind === 'query' && def.flow?.retryable !== undefined) {
    throw new Error(`${where}: retryable is for mutations only`);
  }
}

const SLOT_PARTS: ReadonlySet<string> = new Set(['key', 'info', 'methods', 'inbound']);

function checkSlot(contract: ContractShape, slot: string, def: ProviderSlotDef): void {
  const where = `Provider slot "${slot}" of contract "${contract.id}"`;
  for (const part of Object.keys(def)) {
    if (!SLOT_PARTS.has(part)) throw new Error(`${where}: move methods under "methods"`);
  }
  for (const [method, methodDef] of Object.entries(def.methods ?? {})) {
    if (!MEMBER_PATTERN.test(method)) throw new Error(`${where}: invalid method name "${method}"`);
    checkTimeout(contract, `Provider method "${slot}.${method}"`, methodDef.timeoutMs);
  }
  for (const name of Object.keys(def.inbound ?? {})) {
    if (!MEMBER_PATTERN.test(name)) throw new Error(`${where}: invalid inbound name "${name}"`);
  }
}

const MAX_TIMEOUT_MS = 120_000;

function checkTimeout(contract: ContractShape, what: string, timeoutMs: number | undefined): void {
  if (timeoutMs === undefined) return;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(
      `${what} of contract "${contract.id}" has timeoutMs ${String(timeoutMs)} (expected an integer from 1 to ${String(MAX_TIMEOUT_MS)})`,
    );
  }
}

/**
 * One failure definition per code in every schema of the contract: clients present failures by
 * code, so the code alone must tell which failure it is. Reusing a definition is fine.
 */
function checkFailureCodes(contract: ContractShape): void {
  const schemas: z.core.$ZodType[] = [
    ...Object.values(contract.events ?? {}).map((def) => def.schema),
    ...Object.values(contract.hooks ?? {}).map((def) => def.input),
    ...Object.values(contract.rpc ?? {}).flatMap((def) =>
      def.input === undefined ? [def.output] : [def.input, def.output],
    ),
    ...Object.values(contract.providers ?? {}).flatMap((slot) => [
      ...Object.values(slot.methods ?? {}).flatMap((method) => [method.input, method.output]),
      ...Object.values(slot.inbound ?? {}),
      ...(slot.info === undefined ? [] : [slot.info]),
    ]),
  ];
  const codes = new Map<string, FailureDefinition>();
  for (const schema of schemas) {
    for (const definition of failuresIn(schema)) {
      const other = codes.get(definition.code);
      if (other !== undefined && other !== definition) {
        throw new Error(
          `Failure code "${definition.code}" has two definitions in contract "${contract.id}": define it once and reuse the definition`,
        );
      }
      codes.set(definition.code, definition);
    }
  }
}

const PERMISSION_LIMITS = { label: 60, description: 200, group: 40 } as const;

/** Declared permissions are well-formed; an RPC's `expose.permission` names one of them. */
function checkPermissions(contract: ContractShape): void {
  const declared = contract.permissions ?? {};
  for (const [name, def] of Object.entries<PermissionDef>(declared)) {
    if (!MEMBER_PATTERN.test(name)) {
      throw new Error(`Invalid permission name "${name}" in contract "${contract.id}"`);
    }
    // Read as unknown: the checks exist for declarations the types would reject.
    const raw: Partial<Readonly<Record<keyof PermissionDef, unknown>>> = def;
    for (const field of ['label', 'description'] as const) {
      const value = raw[field];
      if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`Permission "${name}" of contract "${contract.id}" needs a ${field}`);
      }
    }
    for (const field of ['label', 'description', 'group'] as const) {
      const value = raw[field];
      if (typeof value === 'string' && value.length > PERMISSION_LIMITS[field]) {
        throw new Error(
          `The ${field} of permission "${name}" in contract "${contract.id}" has at most ${String(PERMISSION_LIMITS[field])} characters`,
        );
      }
    }
    if (raw.group !== undefined && typeof raw.group !== 'string') {
      throw new Error(`Permission "${name}" of contract "${contract.id}": group must be text`);
    }
    if (raw.dangerous !== undefined && typeof raw.dangerous !== 'boolean') {
      throw new Error(
        `Permission "${name}" of contract "${contract.id}": dangerous must be true or false`,
      );
    }
  }
  for (const [member, def] of Object.entries(contract.rpc ?? {})) {
    const permission = def.expose?.permission;
    if (permission === undefined) continue;
    const where = `RPC "${member}" of contract "${contract.id}"`;
    if (!Object.hasOwn(declared, permission)) {
      throw new Error(`${where}: permission "${permission}" is not declared`);
    }
    if (def.expose?.panel !== 'mod') {
      throw new Error(`${where}: a permission needs expose.panel "mod"`);
    }
  }
}

/** Names follow the member-name rule; user-settable secrets are labelled plain strings. */
function checkSecrets(contract: ContractShape): void {
  for (const [name, def] of Object.entries<SecretDef>(contract.secrets ?? {})) {
    if (!MEMBER_PATTERN.test(name)) {
      throw new Error(`Invalid secret name "${name}" in contract "${contract.id}"`);
    }
    // Read as unknown: the checks exist for declarations the types would reject.
    const raw: Partial<Readonly<Record<'userSettable' | 'label' | 'schema' | 'keyed', unknown>>> =
      def;
    const where = `Secret "${name}" of contract "${contract.id}"`;
    if (raw.userSettable === true) {
      if (typeof raw.label !== 'string' || raw.label.trim() === '') {
        throw new Error(`${where} is user-settable and needs a label`);
      }
      if (raw.schema !== undefined) {
        throw new Error(`${where} is user-settable, so it is a plain string without a schema`);
      }
      if (raw.keyed !== undefined) {
        throw new Error(`${where}: keyed user-settable secrets are not supported yet`);
      }
    } else if (raw.keyed !== undefined && typeof raw.keyed !== 'boolean') {
      throw new Error(`${where}: keyed must be true or false`);
    }
  }
}

/** A `choice()` create must name an own mutation the panel may call (in forms and event payloads). */
function checkChoiceCreates(contract: ContractShape): void {
  const shapeOf = (schema: z.ZodType | undefined) =>
    (schema as { shape?: Readonly<Record<string, z.core.$ZodType>> } | undefined)?.shape ?? {};
  const shapes = [
    shapeOf(contract.settings),
    ...Object.values(contract.widgets ?? {}).map((widget) => shapeOf(widget.config)),
    ...Object.values(contract.overlays ?? {}).map((overlay) => shapeOf(overlay.config)),
    ...Object.values(contract.events ?? {}).map((event) => shapeOf(event.schema)),
  ];
  for (const shape of shapes) {
    for (const fieldSchema of Object.values(shape)) {
      const create = createOf(fieldSchema);
      if (create === undefined) continue;
      const def = create.rpc.startsWith(`${contract.id}.`)
        ? findMember([contract], create.rpc, (c) => c.rpc)
        : undefined;
      if (def === undefined || def.kind === 'query' || def.expose?.panel === undefined) {
        throw new Error(
          `Contract "${contract.id}": choice("${choiceOf(fieldSchema) ?? ''}") create "${create.rpc}" must name an own mutation with expose.panel`,
        );
      }
    }
  }
}

/** Each `choice()` field must name an own query RPC without input and with `expose.panel`. */
function checkChoices(contract: ContractShape): void {
  const forms: [string, z.ZodObject | undefined][] = [
    ['Settings', contract.settings],
    ...Object.entries(contract.widgets ?? {}).map(
      ([name, widget]): [string, z.ZodObject | undefined] => [`Widget "${name}"`, widget.config],
    ),
    ...Object.entries(contract.overlays ?? {}).map(
      ([name, overlay]): [string, z.ZodObject | undefined] => [`Overlay "${name}"`, overlay.config],
    ),
  ];
  for (const [form, schema] of forms) {
    for (const [field, fieldSchema] of Object.entries<z.core.$ZodType>(schema?.shape ?? {})) {
      const rpc = choiceOf(fieldSchema);
      if (rpc === undefined) continue;
      const def = rpc.startsWith(`${contract.id}.`)
        ? findMember([contract], rpc, (c) => c.rpc)
        : undefined;
      if (def?.kind !== 'query' || def.input !== undefined || def.expose?.panel === undefined) {
        throw new Error(
          `${form} of contract "${contract.id}": field "${field}" uses choice("${rpc}"), which must name an own query RPC without input and with expose.panel`,
        );
      }
    }
  }
}

function checkOverlay(contract: ContractShape, name: string, overlay: OverlayDef): void {
  if (!ID_PATTERN.test(name)) {
    throw new Error(
      `Invalid overlay name "${name}" in contract "${contract.id}" (expected ${String(ID_PATTERN)})`,
    );
  }
  const where = `Overlay "${name}" of contract "${contract.id}"`;
  const sources = [contract, ...(overlay.dependencies ?? [])];
  for (const event of overlay.events) {
    const def = findMember(sources, event, (c) => c.events);
    if (!def?.expose?.includes('overlay')) {
      throw new Error(`${where} lists "${event}", which is not an event exposed to overlays`);
    }
  }
  for (const rpc of overlay.rpc) {
    const def = findMember(sources, rpc, (c) => c.rpc);
    if (def?.expose?.overlay !== true) {
      throw new Error(`${where} lists "${rpc}", which is not an RPC exposed to overlays`);
    }
  }
}

function findMember<D>(
  sources: readonly ContractShape[],
  qualified: string,
  group: (contract: ContractShape) => Readonly<Record<string, D>> | undefined,
): D | undefined {
  const dot = qualified.indexOf('.');
  if (dot <= 0) return undefined;
  const owner = sources.find((contract) => contract.id === qualified.slice(0, dot));
  const members = owner ? group(owner) : undefined;
  const member = qualified.slice(dot + 1);
  return members && Object.hasOwn(members, member) ? members[member] : undefined;
}
