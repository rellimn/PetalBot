import { coreContract } from '@petalbot/sdk';
import { useUser } from './context.tsx';
import { createPluginClient } from './plugin-client.ts';

/** The core's permission list, live with every change an owner makes. Created once. */
const core = createPluginClient(coreContract, {
  queries: { 'core.permissions': { refreshOn: ['core.permissionsChanged'] } },
});

/**
 * Whether the logged-in user may do what permission `name` (qualified, e.g.
 * `commands.editCommands`) covers: always for owners; for mods once the list arrived and an
 * owner grants it. Hide or disable what it guards; the server checks again.
 */
export function usePermission(name: string): boolean {
  const owner = useUser().role === 'owner';
  const permissions = core.core.permissions.useQuery({ enabled: !owner });
  return owner || permissions.data?.mods[name] === true;
}
