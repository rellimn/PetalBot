import { z } from 'zod';

/** Metadata key marking a schema as a type the flow engine treats specially. */
export const FLOW_TYPE_META_KEY = 'x-petalbot-type';

export type MarkedFlowType = 'connection' | 'target';

/** The flow type a schema is marked with, looking through default, optional and nullable. */
export function flowTypeOf(schema: z.core.$ZodType): MarkedFlowType | undefined {
  const type = z.globalRegistry.get(schema)?.[FLOW_TYPE_META_KEY];
  if (type === 'connection' || type === 'target') return type;
  const def: object = schema._zod.def;
  const inner = 'innerType' in def ? def.innerType : undefined;
  return typeof inner === 'object' && inner !== null && '_zod' in inner
    ? flowTypeOf(inner as z.core.$ZodType)
    : undefined;
}
