/**
 * The flow type language: what the editor and the checker know about a value. Derived from the
 * zod schemas of contracts, so plugin authors write nothing extra for types.
 */
import { z } from 'zod';
import { choiceOf, createOf, flowTypeOf } from '@petalbot/sdk';

export type FlowType =
  | {
      readonly kind: 'text';
      readonly values?: readonly string[];
      readonly choice?: string;
      /** A mutation that makes a new choice value (`+ New command...`), with its noun. */
      readonly create?: { readonly rpc: string; readonly label: string };
    }
  | {
      readonly kind: 'number';
      readonly integer: boolean;
      readonly min?: number;
      readonly max?: number;
    }
  | { readonly kind: 'yesno' }
  | {
      readonly kind: 'viewer';
      /** Fields beyond a viewer's own, e.g. a chat user's `badges`. */
      readonly extra?: Readonly<Record<string, FlowField>>;
    }
  | { readonly kind: 'connection' }
  | { readonly kind: 'target' }
  /** Milliseconds since the epoch, shown in the instance's time zone. */
  | { readonly kind: 'time' }
  | { readonly kind: 'list'; readonly of: FlowType }
  | { readonly kind: 'object'; readonly fields: Readonly<Record<string, FlowField>> }
  | { readonly kind: 'unsupported'; readonly why: string };

export interface FlowField {
  readonly type: FlowType;
  /** Optional, defaulted or nullable: the value may be missing. */
  readonly optional: boolean;
  readonly label: string;
  /** What the field means, when its schema has a `title` and a `description`. */
  readonly description?: string;
}

export interface TypeOptions {
  /** Read user-shaped objects as viewers (inside an event payload that has a `source`). */
  readonly userAsViewer?: boolean;
}

interface Unwrapped {
  readonly schema: z.core.$ZodType;
  readonly optional: boolean;
  readonly nullable: boolean;
  readonly description: string | undefined;
  readonly title: string | undefined;
}

const WRAPPERS: ReadonlySet<string> = new Set([
  'optional',
  'default',
  'prefault',
  'nullable',
  'readonly',
  'catch',
]);

/** Looks through optional, default, nullable and readonly, keeping the first title and description. */
export function unwrap(schema: z.core.$ZodType): Unwrapped {
  let current = schema;
  let optional = false;
  let nullable = false;
  let description = z.globalRegistry.get(current)?.description;
  let title = z.globalRegistry.get(current)?.title;
  for (;;) {
    const def = current._zod.def as unknown as { type: string; innerType?: z.core.$ZodType };
    if (!WRAPPERS.has(def.type) || def.innerType === undefined) break;
    if (def.type === 'nullable') nullable = true;
    else if (def.type !== 'readonly') optional = true;
    current = def.innerType;
    description ??= z.globalRegistry.get(current)?.description;
    title ??= z.globalRegistry.get(current)?.title;
  }
  return { schema: current, optional, nullable, description, title };
}

const USER_FIELDS = ['id', 'login', 'displayName'] as const;
const VIEWER_KEYS: ReadonlySet<string> = new Set([...USER_FIELDS, 'platform', 'connection']);

function isString(schema: z.core.$ZodType | undefined): boolean {
  return schema !== undefined && unwrap(schema).schema._zod.def.type === 'string';
}

/** The flow type of a schema. */
export function typeOf(schema: z.core.$ZodType, options: TypeOptions = {}): FlowType {
  const marked = flowTypeOf(schema);
  if (marked !== undefined) return { kind: marked };
  const inner = unwrap(schema).schema;
  if (inner !== schema) return typeOf(inner, options);
  const def = schema._zod.def as unknown as Readonly<Record<string, unknown>> & { type: string };
  switch (def.type) {
    case 'string': {
      const choice = choiceOf(schema);
      if (choice === undefined) return { kind: 'text' };
      const create = createOf(schema);
      return create === undefined ? { kind: 'text', choice } : { kind: 'text', choice, create };
    }
    case 'number': {
      // ZodNumber reports its checks; finite bounds only (no bound is +-Infinity or null).
      const number = schema as unknown as {
        isInt: boolean;
        minValue: number | null;
        maxValue: number | null;
      };
      const min = number.minValue;
      const max = number.maxValue;
      return {
        kind: 'number',
        integer: number.isInt,
        ...(min === null ||
        !Number.isFinite(min) ||
        (number.isInt && min === Number.MIN_SAFE_INTEGER)
          ? {}
          : { min }),
        ...(max === null ||
        !Number.isFinite(max) ||
        (number.isInt && max === Number.MAX_SAFE_INTEGER)
          ? {}
          : { max }),
      };
    }
    case 'boolean':
      return { kind: 'yesno' };
    case 'enum': {
      const values = Object.values(def.entries as Record<string, unknown>);
      return values.every((value) => typeof value === 'string')
        ? { kind: 'text', values: values }
        : { kind: 'unsupported', why: 'a numeric enum' };
    }
    case 'literal': {
      const values = def.values as readonly unknown[];
      return values.every((value) => typeof value === 'string')
        ? { kind: 'text', values: values }
        : { kind: 'unsupported', why: 'a non-text literal' };
    }
    case 'array':
      return { kind: 'list', of: typeOf(def.element as z.core.$ZodType, options) };
    case 'object': {
      const shape = def.shape as Readonly<Record<string, z.core.$ZodType>>;
      if (USER_FIELDS.every((field) => isString(shape[field]))) {
        const hasPlace = isString(shape.platform) && shape.connection !== undefined;
        if (hasPlace || options.userAsViewer === true) {
          const extra = Object.fromEntries(
            Object.entries(fieldsOf(schema, options)).filter(([key]) => !VIEWER_KEYS.has(key)),
          );
          return Object.keys(extra).length === 0 ? { kind: 'viewer' } : { kind: 'viewer', extra };
        }
      }
      return { kind: 'object', fields: fieldsOf(schema, options) };
    }
    default:
      return { kind: 'unsupported', why: `a ${def.type} schema` };
  }
}

/** The labelled fields of an object schema; empty for anything else. */
export function fieldsOf(
  schema: z.core.$ZodType,
  options: TypeOptions = {},
): Record<string, FlowField> {
  const def = unwrap(schema).schema._zod.def as unknown as {
    type: string;
    shape?: Readonly<Record<string, z.core.$ZodType>>;
  };
  if (def.type !== 'object' || def.shape === undefined) return {};
  return Object.fromEntries(
    Object.entries(def.shape).map(([key, field]) => {
      const { optional, nullable, description, title } = unwrap(field);
      const flowField: FlowField = {
        type: typeOf(field, options),
        optional: optional || nullable,
        // A title is the label and the description explains it; a description alone is the label.
        label: title ?? description ?? humanize(key),
        ...(title !== undefined && description !== undefined ? { description } : {}),
      };
      return [key, flowField];
    }),
  );
}

/** `newBalance` -> `New balance`. */
export function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const VIEWER_FIELDS: Readonly<Record<string, FlowField>> = {
  id: { type: { kind: 'text' }, optional: false, label: 'Id' },
  login: { type: { kind: 'text' }, optional: false, label: 'Login' },
  displayName: { type: { kind: 'text' }, optional: false, label: 'Display name' },
  platform: { type: { kind: 'text' }, optional: false, label: 'Platform' },
  connection: { type: { kind: 'connection' }, optional: false, label: 'Connection' },
};

/** The fields a value of `type` has (a viewer's fields included); empty for plain values. */
export function fieldsOfType(type: FlowType): Readonly<Record<string, FlowField>> {
  if (type.kind === 'object') return type.fields;
  if (type.kind === 'viewer')
    return type.extra ? { ...VIEWER_FIELDS, ...type.extra } : VIEWER_FIELDS;
  return {};
}

/** Whether a value of type `from` may be used where `to` is expected. */
export function assignable(from: FlowType, to: FlowType): boolean {
  if (from.kind === 'unsupported' || to.kind === 'unsupported') return false;
  switch (to.kind) {
    case 'text':
      // Numbers and connections are rendered or passed as their text.
      return from.kind === 'text' || from.kind === 'number' || from.kind === 'connection';
    case 'target':
      return from.kind === 'target' || from.kind === 'connection';
    case 'list':
      return from.kind === 'list' && assignable(from.of, to.of);
    case 'object': {
      if (from.kind !== 'object' && from.kind !== 'viewer') return false;
      const source = fieldsOfType(from);
      return Object.entries(to.fields).every(([key, field]) => {
        const have = source[key];
        if (have === undefined) return field.optional;
        return assignable(have.type, field.type);
      });
    }
    default:
      return from.kind === to.kind;
  }
}

/** What a value is when the triggers of a flow give it different kinds. */
export const DIFFERS = 'differs between triggers';

function mergeFields(
  records: readonly Readonly<Record<string, FlowField>>[],
): Record<string, FlowField> {
  const keys = [...new Set(records.flatMap((record) => Object.keys(record)))];
  return Object.fromEntries(
    keys.map((key) => {
      const present = records.flatMap((record) =>
        Object.hasOwn(record, key) && record[key] ? [record[key]] : [],
      );
      return [
        key,
        {
          type: mergeTypes(present.map((field) => field.type)),
          optional: present.length < records.length || present.some((field) => field.optional),
          label: present[0]?.label ?? humanize(key),
        },
      ];
    }),
  );
}

/**
 * One type for a value several triggers give: what they share. Fields only some have become
 * optional; kinds that differ make the value unusable.
 */
export function mergeTypes(types: readonly FlowType[]): FlowType {
  const [first, ...rest] = types;
  if (first === undefined) return { kind: 'unsupported', why: DIFFERS };
  if (rest.length === 0) return first;
  if (rest.some((type) => type.kind !== first.kind)) return { kind: 'unsupported', why: DIFFERS };
  switch (first.kind) {
    case 'object':
      return {
        kind: 'object',
        fields: mergeFields(types.map((type) => (type.kind === 'object' ? type.fields : {}))),
      };
    case 'viewer': {
      const extras = types.map((type) => (type.kind === 'viewer' ? (type.extra ?? {}) : {}));
      const extra = mergeFields(extras);
      return Object.keys(extra).length === 0 ? { kind: 'viewer' } : { kind: 'viewer', extra };
    }
    case 'number': {
      const numbers = types.filter((type) => type.kind === 'number');
      const mins = numbers.map((type) => type.min);
      const maxes = numbers.map((type) => type.max);
      return {
        kind: 'number',
        integer: numbers.every((type) => type.integer),
        ...(mins.every((min) => min !== undefined) ? { min: Math.min(...mins) } : {}),
        ...(maxes.every((max) => max !== undefined) ? { max: Math.max(...maxes) } : {}),
      };
    }
    case 'text': {
      const texts = types.filter((type) => type.kind === 'text');
      const values = texts.map((type) => type.values);
      const choice = first.choice;
      return {
        kind: 'text',
        ...(values.every((v) => v !== undefined) ? { values: [...new Set(values.flat())] } : {}),
        ...(choice !== undefined && texts.every((type) => type.choice === choice)
          ? { choice }
          : {}),
      };
    }
    case 'list':
      return {
        kind: 'list',
        of: mergeTypes(types.map((type) => (type.kind === 'list' ? type.of : type))),
      };
    default:
      return first;
  }
}
