import { z } from 'zod';

/** Metadata (and JSON Schema) key naming the RPC that lists a field's valid values. */
export const CHOICE_META_KEY = 'x-petalbot-choices';
/** Metadata keys of a choice's create mutation and its noun (`+ New command...`). */
export const CHOICE_CREATE_KEY = 'x-petalbot-choice-create';
export const CHOICE_CREATE_LABEL_KEY = 'x-petalbot-choice-create-label';

declare const choiceRpc: unique symbol;

/** A string field whose valid values come from an RPC at runtime (see {@link choice}). */
export type Choice<Rpc extends string = string> = z.ZodString & { readonly [choiceRpc]: Rpc };

/** Output schema of an RPC named by {@link choice}: `[{ value, label }]`. */
export const Choices = z.array(
  z.object({
    value: z.string(),
    label: z.string(),
    /**
     * Kept for values already stored (an archived currency): labels still show, pickers don't
     * offer it.
     */
    hidden: z.boolean().optional(),
  }),
);
export type ChoiceList = z.output<typeof Choices>;

/**
 * A field whose valid values the plugin only knows at runtime, e.g. one of the counters a user
 * created. `rpc` names an own RPC without input, with output {@link Choices} and `expose.panel`;
 * generated forms render a select filled by it. The server only checks that the value is a string.
 * Allowed in top-level fields of `settings`, widget `config` and overlay `config`.
 */
export interface ChoiceOptions {
  /**
   * An own mutation with `expose.panel` that makes a new value: input `{ name: string }`, output
   * `Result({ value: string })`. The flow editor's trigger filter offers `+ New <createLabel>...`.
   */
  readonly create: string;
  /** The noun: `command` gives `+ New command...`. */
  readonly createLabel: string;
}

export function choice<const Rpc extends string>(rpc: Rpc, options?: ChoiceOptions): Choice<Rpc> {
  return z.string().meta({
    [CHOICE_META_KEY]: rpc,
    ...(options === undefined
      ? {}
      : { [CHOICE_CREATE_KEY]: options.create, [CHOICE_CREATE_LABEL_KEY]: options.createLabel }),
  }) as Choice<Rpc>;
}

/** The create mutation of a {@link choice} field and its noun, if it has one. */
export function createOf(schema: z.core.$ZodType): { rpc: string; label: string } | undefined {
  const meta = z.globalRegistry.get(schema);
  const rpc = meta?.[CHOICE_CREATE_KEY];
  const label = meta?.[CHOICE_CREATE_LABEL_KEY];
  if (typeof rpc === 'string' && typeof label === 'string') return { rpc, label };
  const def: object = schema._zod.def;
  const inner = 'innerType' in def ? def.innerType : undefined;
  return typeof inner === 'object' && inner !== null && '_zod' in inner
    ? createOf(inner as z.core.$ZodType)
    : undefined;
}

/** The RPC a {@link choice} field names, looking through default, optional and nullable. */
export function choiceOf(schema: z.core.$ZodType): string | undefined {
  const rpc = z.globalRegistry.get(schema)?.[CHOICE_META_KEY];
  if (typeof rpc === 'string') return rpc;
  const def: object = schema._zod.def;
  const inner = 'innerType' in def ? def.innerType : undefined;
  return typeof inner === 'object' && inner !== null && '_zod' in inner
    ? choiceOf(inner as z.core.$ZodType)
    : undefined;
}
