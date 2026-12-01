import { useEffect, useRef } from 'react';
import { coreContract } from '@petalbot/sdk';
import { usePlugins, usePluginsLoaded, useUser } from './context.tsx';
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
  const enabled = options.enabled ?? true;
  const query = core.core.permissions.useQuery({ enabled });
  // A plugin that starts brings its permissions (and their grants) along: ask again. The first
  // plugin list only tells which plugins were running all along: the first answer has them.
  const running = useRunningPlugins();
  const loaded = usePluginsLoaded();
  const seen = useRef<string | undefined>(undefined);
  const { refetch } = query;
  useEffect(() => {
    if (!loaded || seen.current === running) return;
    const before = seen.current === undefined ? undefined : new Set(seen.current.split('\n'));
    seen.current = running;
    if (!before || !enabled || running.split('\n').every((id) => before.has(id))) return;
    // Several components may ask at once: share one request.
    void refetch({ cancelRefetch: false });
  }, [running, loaded, enabled, refetch]);
  return query.data?.mods;
}

/** The ids of the running plugins, as one string (stable while nothing starts or stops). */
function useRunningPlugins(): string {
  const plugins = usePlugins();
  return [...plugins.values()]
    .filter((info) => info.state === 'running')
    .map((info) => info.id)
    .sort()
    .join('\n');
}

/**
 * Whether `usePermission` answers for real: false for mods while the grants are still loading.
 * Pages wait for it before showing a "Only the owner can ..." note, so it doesn't flash.
 */
export function usePermissionsLoaded(): boolean {
  const owner = useUser().role === 'owner';
  const grants = usePermissionGrants({ enabled: !owner });
  return owner || grants !== undefined;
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
