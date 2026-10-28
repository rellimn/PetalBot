import type { z } from 'zod';
import type { Choices, CoreFlowInfo, Role } from '@petalbot/sdk';

/**
 * The manual flows a caller may pick for a Run flow widget: a mod only those the owner switched
 * on, unless the mod may edit flows anyway. `role` is undefined for calls that don't come from a
 * panel user (all flows). The core checks again when the button is pressed.
 */
export function flowChoices(
  flows: readonly CoreFlowInfo[],
  mayEditFlows: boolean,
  role: Role | undefined,
): z.output<typeof Choices> {
  return flows
    .filter((flow) => role !== 'mod' || mayEditFlows || flow.modsMayUse)
    .map((flow) => ({ value: flow.id, label: flow.name }));
}
