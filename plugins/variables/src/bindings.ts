/**
 * Where a display's slots get their values. A slot binds to a global variable's value or name, or
 * to fixed text; a slot without a binding follows the overlay's Variable (a number slot its value,
 * a text slot its name), so the Counter needs no bindings at all. Bindings are stored by slot id,
 * so renaming a slot keeps them, and parsed one by one: a kind this version doesn't know (a later
 * plugin value, say) counts as unbound instead of breaking the overlay.
 */
import { z } from 'zod';
import type { CoreVariableValue } from '@petalbot/sdk';
import type { ComponentBody, SlotValues } from './component/schema.ts';
import { valueOfText } from './component/slots.ts';

export const Binding = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('variable'), variable: z.string() }),
  z.object({ kind: z.literal('variableName'), variable: z.string() }),
  z.object({ kind: z.literal('fixed'), value: z.string().max(200) }),
]);
export type Binding = z.output<typeof Binding>;

interface BoundConfig {
  readonly variable: string;
  readonly bindings: Readonly<Record<string, unknown>>;
}

type Known = Readonly<Record<string, { readonly name: string; readonly value: CoreVariableValue }>>;

/** At most this many variables per overlay (what `core.variableValues` answers in one call). */
const MAX_IDS = 20;

/** The binding of a slot, or undefined when it has none this version understands. */
export function bindingOf(config: BoundConfig, slotId: string): Binding | undefined {
  const parsed = Binding.safeParse(config.bindings[slotId]);
  return parsed.success ? parsed.data : undefined;
}

/** The variable ids an overlay needs: its Variable and every bound variable, once each. */
export function variableIdsOf(config: BoundConfig, component: ComponentBody): string[] {
  const ids = [config.variable];
  for (const slot of component.slots) {
    const binding = bindingOf(config, slot.id);
    if (binding !== undefined && binding.kind !== 'fixed' && !ids.includes(binding.variable)) {
      ids.push(binding.variable);
    }
  }
  return ids.slice(0, MAX_IDS);
}

/** Values by slot name; a slot bound to a variable that isn't there stays unset. */
export function slotValues(
  config: BoundConfig,
  component: ComponentBody,
  known: Known,
): SlotValues {
  const values: Record<string, string | number | boolean | undefined> = {};
  for (const slot of component.slots) {
    const binding = bindingOf(config, slot.id);
    if (binding?.kind === 'fixed') {
      values[slot.name] = valueOfText(slot, binding.value);
      continue;
    }
    const entry = known[binding?.variable ?? config.variable];
    const asName = binding === undefined ? slot.type === 'text' : binding.kind === 'variableName';
    values[slot.name] = asName ? entry?.name : entry?.value;
  }
  return values;
}
