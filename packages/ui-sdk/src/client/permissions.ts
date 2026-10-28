import { coreContract } from '@petalbot/sdk';
import { useUser } from './context.tsx';
import { createPluginClient } from './plugin-client.ts';

/**
 * The core's own client, created once. As the owner of the `core.*` queries it also gives every
 * other use of them (choice dropdowns, plugin clients) their live definitions.
 */
const core = createPluginClient(coreContract, {
  queries: {
    'core.permissions': { refreshOn: ['core.permissionsChanged'] },
    'core.variables': { refreshOn: ['core.listsChanged'] },
    'core.manualFlows': { refreshOn: ['core.listsChanged'] },
    'core.themeOptions': { refreshOn: ['core.listsChanged'] },
    'core.themeTokens': { refreshOn: ['core.listsChanged'] },
    'core.variableValues': {
      update: {
        'core.variableChanged': (data, event) =>
          Object.hasOwn(data, event.payload.variable)
            ? {
                ...data,
                [event.payload.variable]: { name: event.payload.name, value: event.payload.value },
              }
            : data,
      },
    },
  },
});

/**
 * What owners currently grant to mods, by qualified permission name (live; undefined while
 * loading). For pages that show the permissions themselves; elsewhere use `usePermission`.
 */
export function usePermissionGrants(
  options: { readonly enabled?: boolean } = {},
): Readonly<Record<string, boolean>> | undefined {
  return core.core.permissions.useQuery({ enabled: options.enabled ?? true }).data?.mods;
}

/**
 * Whether the logged-in user may do what permission `name` (qualified, e.g.
 * `commands.editCommands`) covers: always for owners; for mods once the list arrived and an
 * owner grants it. Hide or disable what it guards; the server checks again.
 */
export function usePermission(name: string): boolean {
  const owner = useUser().role === 'owner';
  const grants = usePermissionGrants({ enabled: !owner });
  return owner || grants?.[name] === true;
}
