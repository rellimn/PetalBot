/**
 * The blocks plugins offer to flows: flow-marked events (triggers), mutations (steps) and queries
 * (values), with their types. Built on the server from the contracts and served as JSON.
 */
import type { z } from 'zod';
import {
  TriggerFields,
  failuresIn,
  type ContractShape,
  type FailureReason,
  type FlowGroup,
  type RpcDef,
} from '@petalbot/sdk';
import { fieldsOf, typeOf, unwrap, type FlowField, type FlowType } from './types.ts';

export interface CatalogTrigger {
  /** Qualified event name, e.g. `stream.raid`. */
  readonly id: string;
  readonly plugin: string;
  readonly member: string;
  /** The contract's major version. */
  readonly major: number;
  readonly label: string;
  readonly description?: string;
  /** The sidebar group the editor lists it under; `misc` when the contract names none. */
  readonly group: FlowGroup | 'misc';
  /** The name its values live under in expressions, e.g. `raid`. */
  readonly root: string;
  readonly payload: FlowType;
  /** The payload has a `user`: flows get it as the root `user`. */
  readonly hasUser: boolean;
  /** The payload has a `source`: flows get its connection as the root `connection`. */
  readonly hasConnection: boolean;
  readonly filter: Readonly<Record<string, FlowField>>;
  /** Where typed values of `at` per value of filter `by` come from (the contract's mark). */
  readonly fieldsFrom?: {
    readonly by: string;
    readonly at: string;
    readonly rpc: string;
    readonly refreshOn?: string;
  };
  /** The typed fields of payload field `at`, per value of filter field `by`, as last read. */
  readonly fields?: {
    readonly by: string;
    readonly at: string;
    readonly values: Readonly<Record<string, Readonly<Record<string, FlowField>>>>;
  };
}

export interface CatalogStep {
  readonly id: string;
  readonly plugin: string;
  readonly member: string;
  readonly major: number;
  readonly label: string;
  readonly description?: string;
  readonly inputs: Readonly<Record<string, FlowField>>;
  readonly outputs: Readonly<Record<string, FlowField>>;
  readonly failures: readonly { readonly code: string; readonly reason: FailureReason }[];
  readonly retryable: boolean;
  readonly timeoutMs?: number;
  readonly group: FlowGroup | 'misc';
  /** The input or output key whose value a run's result line shows. */
  readonly summary?: string;
  /** A query offered as a step (it changes nothing). */
  readonly query?: true;
  /** The success value as a whole is this one output (a viewer), not its fields. */
  readonly wholeOutput?: string;
}

export interface CatalogValue {
  readonly id: string;
  readonly plugin: string;
  readonly member: string;
  readonly major: number;
  readonly label: string;
  readonly description?: string;
  readonly inputs: Readonly<Record<string, FlowField>>;
  readonly output: FlowType;
  readonly mayBeMissing: boolean;
  readonly group: FlowGroup | 'misc';
}

export interface Catalog {
  readonly triggers: readonly CatalogTrigger[];
  readonly steps: readonly CatalogStep[];
  readonly values: readonly CatalogValue[];
  readonly plugins: readonly {
    readonly id: string;
    /** How the panel names the plugin (flow editor groups). */
    readonly name: string;
    readonly version: string;
    readonly running: boolean;
  }[];
  /** Flow-marked members flows can't use, and why. */
  readonly skipped: readonly { readonly id: string; readonly why: string }[];
}

export interface CatalogSource {
  readonly contract: ContractShape;
  readonly running: boolean;
  /** Default: the id, capitalized. */
  readonly name?: string;
}

export function majorOf(version: string): number {
  return Number.parseInt(version, 10);
}

/** The success schema of a `Result(...)` output, or undefined for a plain output. */
function successOf(output: z.core.$ZodType): z.core.$ZodType | undefined {
  const def = output._zod.def as unknown as { type: string; options?: readonly z.core.$ZodType[] };
  const candidates = def.type === 'union' ? (def.options ?? []) : [output];
  return candidates.find((option) => {
    const shape = (option._zod.def as unknown as { shape?: Record<string, z.core.$ZodType> }).shape;
    const ok = shape?.ok?._zod.def as unknown as
      { type: string; values?: readonly unknown[] } | undefined;
    return ok?.type === 'literal' && ok.values?.[0] === true;
  });
}

function withoutOk(fields: Record<string, FlowField>): Record<string, FlowField> {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'ok'));
}

/** The first required input flows can't fill, if any. */
function unusableInput(inputs: Readonly<Record<string, FlowField>>): string | undefined {
  return Object.entries(inputs).find(
    ([, field]) => !field.optional && field.type.kind === 'unsupported',
  )?.[0];
}

const described = (description: string | undefined) =>
  description === undefined ? {} : { description };

/** A step's outputs: the success fields, or the whole success value as one output. */
function stepOutputs(def: RpcDef): {
  outputs: Record<string, FlowField>;
  wholeOutput?: string;
} {
  const success = successOf(def.output);
  const outputType = typeOf(success ?? def.output);
  if (outputType.kind === 'viewer') {
    // A viewer is one value (`steps.<id>.viewer`), not five text fields.
    const extra = Object.entries(outputType.extra ?? {}).filter(([key]) => key !== 'ok');
    const viewer: FlowType =
      extra.length === 0
        ? { kind: 'viewer' }
        : { kind: 'viewer', extra: Object.fromEntries(extra) };
    return {
      outputs: { viewer: { type: viewer, optional: false, label: 'Viewer' } },
      wholeOutput: 'viewer',
    };
  }
  if (success !== undefined) return { outputs: withoutOk(fieldsOf(success)) };
  return {
    outputs:
      outputType.kind === 'object'
        ? outputType.fields
        : { result: { type: outputType, optional: false, label: 'Result' } },
  };
}

export function buildCatalog(sources: readonly CatalogSource[]): Catalog {
  const triggers: CatalogTrigger[] = [];
  const steps: CatalogStep[] = [];
  const values: CatalogValue[] = [];
  const skipped: { id: string; why: string }[] = [];
  for (const { contract } of sources) {
    const major = majorOf(contract.version);
    const base = (member: string) => ({
      id: `${contract.id}.${member}`,
      plugin: contract.id,
      member,
      major,
    });
    for (const [member, def] of Object.entries(contract.events ?? {})) {
      if (def.flow === undefined) continue;
      const shape =
        (
          unwrap(def.schema).schema._zod.def as unknown as {
            shape?: Record<string, z.core.$ZodType>;
          }
        ).shape ?? {};
      const hasConnection = shape.source !== undefined;
      const payload = typeOf(def.schema, { userAsViewer: hasConnection });
      const payloadFields = payload.kind === 'object' ? payload.fields : {};
      triggers.push({
        ...base(member),
        label: def.flow.label,
        ...described(def.flow.description),
        group: def.flow.group ?? 'misc',
        root: member,
        payload,
        hasUser: payloadFields.user?.type.kind === 'viewer',
        hasConnection,
        filter: Object.fromEntries(
          (def.flow.filter ?? []).flatMap((field) => {
            const found = payloadFields[field];
            return found === undefined ? [] : [[field, found]];
          }),
        ),
        ...(def.flow.fields === undefined ? {} : { fieldsFrom: { ...def.flow.fields } }),
      });
    }
    for (const [member, def] of Object.entries<RpcDef>(contract.rpc ?? {})) {
      if (def.flow === undefined) continue;
      const id = `${contract.id}.${member}`;
      // Users in inputs are viewers too: flows pass a viewer, the RPC drops the extra fields.
      const inputs = def.input === undefined ? {} : fieldsOf(def.input, { userAsViewer: true });
      const unusable = unusableInput(inputs);
      if (unusable !== undefined) {
        skipped.push({ id, why: `input "${unusable}" has a type flows can't fill` });
        continue;
      }
      const group = def.flow.group ?? 'misc';
      const query = def.kind === 'query';
      if (query && def.flow.step !== true) {
        const success = successOf(def.output);
        const { nullable, optional } = unwrap(def.output);
        values.push({
          ...base(member),
          label: def.flow.label,
          ...described(def.flow.description),
          inputs,
          output: typeOf(success ?? def.output),
          mayBeMissing: nullable || optional,
          group,
        });
        continue;
      }
      const { outputs, wholeOutput } = stepOutputs(def);
      const summary = def.flow.summary;
      steps.push({
        ...base(member),
        label: def.flow.label,
        ...described(def.flow.description),
        inputs,
        outputs,
        failures: [...failuresIn(def.output)].map(({ code, reason }) => ({ code, reason })),
        retryable: !query && def.flow.retryable === true,
        ...(def.timeoutMs === undefined ? {} : { timeoutMs: def.timeoutMs }),
        group,
        ...(summary !== undefined &&
        (Object.hasOwn(inputs, summary) || Object.hasOwn(outputs, summary))
          ? { summary }
          : {}),
        ...(query ? { query: true as const } : {}),
        ...(wholeOutput === undefined ? {} : { wholeOutput }),
      });
    }
  }
  return {
    triggers,
    steps,
    values,
    plugins: sources.map(({ contract, running, name }) => ({
      id: contract.id,
      name: name ?? contract.id.charAt(0).toUpperCase() + contract.id.slice(1),
      version: contract.version,
      running,
    })),
    skipped,
  };
}

/** A typed trigger field as flows know it. */
export function toFlowField(field: z.output<typeof TriggerFields>[string][string]): FlowField {
  const { type } = field;
  const flowType: FlowType =
    type.kind === 'text'
      ? type.values === undefined
        ? { kind: 'text' }
        : { kind: 'text', values: type.values }
      : type.kind === 'number'
        ? { kind: 'number', integer: type.integer }
        : { kind: type.kind };
  return { type: flowType, optional: field.optional, label: field.label };
}

/**
 * The catalog with trigger `id`'s typed fields set from what its `fieldsFrom.rpc` answered; fields
 * that don't parse leave the trigger without typed fields.
 */
export function withTriggerFields(catalog: Catalog, id: string, raw: unknown): Catalog {
  const trigger = catalog.triggers.find((t) => t.id === id);
  if (trigger?.fieldsFrom === undefined) return catalog;
  const parsed = TriggerFields.safeParse(raw);
  const rest: CatalogTrigger = Object.fromEntries(
    Object.entries(trigger).filter(([key]) => key !== 'fields'),
  ) as unknown as CatalogTrigger;
  const next: CatalogTrigger = parsed.success
    ? {
        ...rest,
        fields: {
          by: trigger.fieldsFrom.by,
          at: trigger.fieldsFrom.at,
          values: Object.fromEntries(
            Object.entries(parsed.data).map(([value, fields]) => [
              value,
              Object.fromEntries(
                Object.entries(fields).map(([name, field]) => [name, toFlowField(field)]),
              ),
            ]),
          ),
        },
      }
    : rest;
  return { ...catalog, triggers: catalog.triggers.map((t) => (t.id === id ? next : t)) };
}
