import { usePermission } from '@petalbot/ui-sdk';

/** Edit rights for flows: owners, and mods with the permission Edit flows. */
export function useCanEditFlows(): boolean {
  return usePermission('core.editFlows');
}

/** Edit rights for variables: owners, and mods with the permission Edit variables. */
export function useCanEditVariables(): boolean {
  return usePermission('core.editVariables');
}
