import { useNavigate } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';
import { Fragment, useState } from 'react';
import {
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  Menu,
  SortHeader,
  Switch,
  Table,
  Tag,
  sortRows,
  useApi,
  useConnection,
  usePlugins,
  useSort,
  useStore,
  useToast,
  type DiscoveryProblem,
  type PluginInfo,
} from '@petalbot/ui-sdk';
import { deletePluginData, rescanPlugins } from '../app/endpoints.ts';
import { OwnerOnly } from '../app/OwnerOnly.tsx';
import { errorText, usePluginActions } from '../plugins/actions.tsx';
import styles from './admin.module.css';
import { StateMark } from './StateMark.tsx';
import { PageHeader } from '../shell/PageHeader.tsx';

export function useDiscoveryProblems(): readonly DiscoveryProblem[] {
  const connection = useConnection();
  return useStore(connection.state, (state) => state.problems);
}

type SortKey = 'name' | 'version' | 'state';

/** Problems first: failed, degraded, on the way, disabled, then running. */
function stateRank(info: PluginInfo): number {
  switch (info.state) {
    case 'failed':
      return 0;
    case 'running':
      return info.degraded ? 1 : 5;
    case 'starting':
      return 2;
    case 'stopping':
      return 3;
    case 'disabled':
      return 4;
  }
}

const sortValue = (info: PluginInfo, key: SortKey): string | number =>
  key === 'name' ? info.name : key === 'version' ? info.version : stateRank(info);

export function PluginsPage() {
  return (
    <OwnerOnly>
      <PluginsContent />
    </OwnerOnly>
  );
}

function PluginsContent() {
  const api = useApi();
  const toast = useToast();
  const connection = useConnection();
  const navigate = useNavigate();
  const plugins = usePlugins();
  const problems = useDiscoveryProblems();
  const actions = usePluginActions();
  const [rescanning, setRescanning] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const { sort, toggle } = useSort<SortKey>(
    { key: 'name', dir: 'asc' },
    { name: 'asc', version: 'asc', state: 'asc' },
  );
  const rows = sortRows([...plugins.values()], (info) => sortValue(info, sort.key), sort.dir);

  const rescan = async (): Promise<void> => {
    setRescanning(true);
    try {
      await rescanPlugins(api);
      await connection.refreshPlugins();
    } catch (error) {
      toast({ title: 'Rescan failed', description: errorText(error), tone: 'danger' });
    } finally {
      setRescanning(false);
    }
  };

  const nameOf = (id: string): string => plugins.get(id)?.name ?? id;
  const deleteData = async (id: string): Promise<void> => {
    setDeleteBusy(true);
    try {
      const result = await deletePluginData(api, id);
      toast({
        title: `Deleted the data of ${nameOf(id)}`,
        description: `${String(result.droppedTables.length)} tables, ${String(result.overlayInstances)} overlay instances`,
        tone: 'success',
      });
      setDeleting(null);
    } catch (error) {
      toast({
        title: `Could not delete the data of ${nameOf(id)}`,
        description: errorText(error),
        tone: 'danger',
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader title="Plugins" pinKey="/admin/plugins">
        <Button
          icon={RefreshCw}
          loading={rescanning}
          onClick={() => {
            void rescan();
          }}
        >
          Rescan
        </Button>
      </PageHeader>
      {problems.length > 0 ? (
        <Banner tone="warning">
          <div>
            {problems.length === 1
              ? '1 folder could not be read'
              : `${String(problems.length)} folders could not be read`}
          </div>
          <ul className={styles.problems}>
            {problems.map((problem) => (
              <li key={problem.dir}>
                <code>{problem.dir}</code> {problem.message}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState
          title="No plugins"
          action={
            <Button
              icon={RefreshCw}
              loading={rescanning}
              onClick={() => {
                void rescan();
              }}
            >
              Rescan
            </Button>
          }
        >
          Put plugin folders into a plugin directory.
        </EmptyState>
      ) : (
        <Table label="Plugins">
          <thead>
            <tr>
              <SortHeader label="Name" sortKey="name" sort={sort} onSort={toggle} />
              <SortHeader
                label="Version"
                sortKey="version"
                sort={sort}
                onSort={toggle}
                className={styles.version}
              />
              <SortHeader
                label="State"
                sortKey="state"
                sort={sort}
                onSort={toggle}
                className={styles.stateColumn}
              />
              <th scope="col">Enabled</th>
              <th scope="col" data-actions>
                <span className={styles.srOnly}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((info) => {
              const moving = info.state === 'starting' || info.state === 'stopping';
              return (
                <Fragment key={info.id}>
                  <tr>
                    <td>
                      <span className={styles.pluginName}>
                        {info.name}
                        {info.devOnly ? <Tag>Dev only</Tag> : null}
                      </span>
                      <span className={styles.pluginId}>{info.id}</span>
                      {/* Phones: the state (only exceptions show one) under the name. */}
                      <span className={styles.stateInline}>
                        <StateMark info={info} />
                      </span>
                    </td>
                    <td className={`${styles.muted ?? ''} ${styles.version ?? ''}`}>
                      {info.version}
                    </td>
                    <td className={styles.stateColumn}>
                      <StateMark info={info} />
                    </td>
                    <td>
                      <Switch
                        label={`${info.name} enabled`}
                        checked={actions.shownEnabled(info)}
                        disabled={moving}
                        onCheckedChange={(on) => {
                          void actions.run(on ? 'enable' : 'disable', info.id);
                        }}
                      />
                    </td>
                    <td data-actions>
                      <Menu
                        label={`${info.name} actions`}
                        items={[
                          {
                            label: 'Reload',
                            disabled: info.state !== 'running',
                            ...(info.state === 'running' ? {} : { hint: 'Start the plugin first' }),
                            onSelect: () => {
                              void actions.run('reload', info.id);
                            },
                          },
                          ...(info.accounts
                            ? [
                                {
                                  label: 'Accounts',
                                  onSelect: () => {
                                    void navigate({ to: '/admin/accounts' });
                                  },
                                },
                              ]
                            : info.hasSettings === false
                              ? []
                              : [
                                  {
                                    label: 'Settings',
                                    onSelect: () => {
                                      void navigate({
                                        to: '/settings/$pluginId',
                                        params: { pluginId: info.id },
                                      });
                                    },
                                  },
                                ]),
                          {
                            label: 'Delete data...',
                            tone: 'danger',
                            disabled: info.enabled,
                            ...(info.enabled ? { hint: 'Disable the plugin first' } : {}),
                            onSelect: () => {
                              setDeleting(info.id);
                            },
                          },
                        ]}
                      />
                    </td>
                  </tr>
                  {info.state === 'failed' && info.error !== undefined ? (
                    <tr>
                      <td colSpan={5} className={styles.errorRow}>
                        {info.error}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </Table>
      )}
      {actions.dialog}
      {deleting === null ? null : (
        <ConfirmDialog
          open
          title={`Delete all data of ${nameOf(deleting)}?`}
          message="Its tables, stored values, settings, secrets and overlay instances are deleted. This cannot be undone."
          confirmLabel="Delete data"
          tone="danger"
          requireText={deleting}
          busy={deleteBusy}
          onConfirm={() => {
            void deleteData(deleting);
          }}
          onCancel={() => {
            setDeleting(null);
          }}
        />
      )}
    </div>
  );
}
