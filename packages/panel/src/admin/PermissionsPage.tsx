import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import {
  LoadFailed,
  Spinner,
  Status,
  Surface,
  SurfaceSection,
  Switch,
  Toggletip,
  useApi,
  usePermissionGrants,
  usePlugins,
  type PluginInfo,
  useToast,
  useUser,
  type Api,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import { pluginLabel } from '../shell/navigation.ts';
import styles from './admin.module.css';
import { PageHeader } from '../shell/PageHeader.tsx';

/** One declared permission as `GET /api/permissions` lists it. */
export interface PermissionEntry {
  readonly name: string;
  readonly plugin: string;
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly dangerous: boolean;
  readonly group: string | null;
  readonly mods: boolean;
}

const permissionsKey = ['permissions'] as const;

const loadPermissions = async (api: Api) =>
  ((await api.get('/api/permissions')) as { permissions: PermissionEntry[] }).permissions;

const savePermission = async (api: Api, name: string, mods: boolean) =>
  (await api.put(`/api/permissions/${encodeURIComponent(name)}`, { mods })) as PermissionEntry;

/** Sections in list order: one per group, or per plugin for permissions without one. */
function sectionsOf(entries: readonly PermissionEntry[], names: ReadonlyMap<string, PluginInfo>) {
  const cards = new Map<string, { title: string; entries: PermissionEntry[] }>();
  for (const entry of entries) {
    const title = entry.group ?? names.get(entry.plugin)?.name ?? pluginLabel(entry.plugin);
    const id = `${entry.plugin}\n${title}`;
    const card = cards.get(id) ?? { title, entries: [] };
    card.entries.push(entry);
    cards.set(id, card);
  }
  return [...cards.entries()];
}

/** System > Permissions: what mods may do. Mods see it read-only. */
export function PermissionsPage() {
  const api = useApi();
  const user = useUser();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: permissionsKey, queryFn: () => loadPermissions(api) });
  // Live: grants changed elsewhere show at once, and starting or stopping plugins add or
  // remove their permissions.
  const grants = usePermissionGrants();
  const plugins = usePlugins();
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: permissionsKey });
  }, [grants, plugins, queryClient]);
  const change = useMutation({
    mutationFn: ({ name, mods }: { name: string; mods: boolean }) =>
      savePermission(api, name, mods),
    onSuccess: (saved) => {
      queryClient.setQueryData<PermissionEntry[]>(permissionsKey, (current) =>
        current?.map((entry) => (entry.name === saved.name ? saved : entry)),
      );
    },
    onError: (error) => {
      toast({ title: 'Permission not changed', description: errorText(error), tone: 'danger' });
    },
  });
  const owner = user.role === 'owner';

  let content;
  if (list.data === undefined) {
    content = list.isError ? (
      <LoadFailed
        what="the permissions"
        onRetry={() => {
          void list.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading the permissions" />
    );
  } else {
    content = (
      <div className={styles.readable}>
        <Surface title="What mods may do">
          {sectionsOf(list.data, plugins).map(([id, section]) => (
            <SurfaceSection key={id} title={section.title}>
              <ul className={styles.permissions}>
                {section.entries.map((entry) => (
                  <li key={entry.name} className={styles.permission}>
                    <span className={styles.permissionLabel}>
                      {entry.label}
                      {entry.description === '' ? null : (
                        <Toggletip label={`About ${entry.label}`}>{entry.description}</Toggletip>
                      )}
                      {entry.dangerous ? <Status tone="danger">Dangerous</Status> : null}
                    </span>
                    <Switch
                      label={`Mods may: ${entry.label}`}
                      checked={
                        change.isPending && change.variables.name === entry.name
                          ? change.variables.mods
                          : (grants?.[entry.name] ?? entry.mods)
                      }
                      disabled={!owner || change.isPending}
                      onCheckedChange={(mods) => {
                        change.mutate({ name: entry.name, mods });
                      }}
                    />
                  </li>
                ))}
              </ul>
            </SurfaceSection>
          ))}
        </Surface>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Permissions" pinKey="/admin/permissions" />
      <p className={styles.note}>
        {owner ? 'Owners can always do everything.' : 'Only the owner can change permissions.'}
      </p>
      {content}
    </div>
  );
}
