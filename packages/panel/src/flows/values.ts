import type { Catalog, Trigger, Variable } from '@petalbot/flows';

/** What starts a flow, as the list and the trigger petal show it. */
export function triggerLabel(
  trigger: Trigger | undefined,
  catalog: Catalog | undefined,
  variables: readonly Pick<Variable, 'id' | 'name'>[],
): string {
  if (trigger === undefined) return 'Inputs';
  switch (trigger.type) {
    case 'event':
      return catalog?.triggers.find((t) => t.id === trigger.event)?.label ?? trigger.event;
    case 'schedule':
      return `Every ${String(trigger.everyMinutes)} min${trigger.onlyWhileLive ? ', while live' : ''}`;
    case 'manual':
      return 'Manually';
    case 'variable': {
      const name = variables.find((v) => v.id === trigger.variable)?.name ?? 'unknown variable';
      return `vars.${name} changed`;
    }
  }
}
