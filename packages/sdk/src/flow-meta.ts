import { z } from 'zod';

/** Metadata key marking a schema as a type the flow engine treats specially. */
export const FLOW_TYPE_META_KEY = 'x-petalbot-type';

export type MarkedFlowType = 'connection' | 'target' | 'time';

/** The flow type a schema is marked with, looking through default, optional and nullable. */
export function flowTypeOf(schema: z.core.$ZodType): MarkedFlowType | undefined {
  const type = z.globalRegistry.get(schema)?.[FLOW_TYPE_META_KEY];
  if (type === 'connection' || type === 'target' || type === 'time') return type;
  const def: object = schema._zod.def;
  const inner = 'innerType' in def ? def.innerType : undefined;
  return typeof inner === 'object' && inner !== null && '_zod' in inner
    ? flowTypeOf(inner as z.core.$ZodType)
    : undefined;
}

/**
 * A point in time: integer milliseconds since the epoch. Flows show it as a time in the
 * instance's time zone (`21:30`, `| date`, `| relative`) and compare it with "is before/after".
 */
export function time(): z.ZodNumber {
  return z
    .number()
    .int()
    .meta({ [FLOW_TYPE_META_KEY]: 'time' });
}
