import { z } from 'zod';

/** One typed field of {@link TriggerFields}: a closed list of flow types. */
export const TriggerFieldType = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), values: z.array(z.string()).optional() }),
  z.object({ kind: z.literal('number'), integer: z.boolean() }),
  z.object({ kind: z.literal('yesno') }),
  z.object({ kind: z.literal('viewer') }),
  z.object({ kind: z.literal('time') }),
]);
export const TriggerField = z.object({
  label: z.string(),
  optional: z.boolean(),
  type: TriggerFieldType,
});
/** Output of an {@link EventFlowDef} `fields.rpc`: per filter value, the typed fields of `at`. */
export const TriggerFields = z.record(z.string(), z.record(z.string(), TriggerField));
export type TriggerFields = z.output<typeof TriggerFields>;
