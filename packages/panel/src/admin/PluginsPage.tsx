import { useNavigate } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';
import { Fragment, useState } from 'react';
import {
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  Menu,
  Status,
  Switch,
  Tag,
  useApi,
  useConnection,
  usePlugins,
  useStore,
  useToast,
  type DiscoveryProblem,
  type PluginInfo,
} from '@petalbot/ui-sdk';
import { deletePluginData, rescanPlugins } from '../app/endpoints.ts';
import { OwnerOnly } from '../app/OwnerOnly.tsx';
import { errorText, usePluginActions } from '../plugins/actions.tsx';
import styles from './admin.module.css';
import { PageHeader } from '../shell/PageHeader.tsx';

export function useDiscoveryProblems(): readonly DiscoveryProblem[] {
  const connection = useConnection();
  return useStore(connection.state, (state) => state.problems);
}

/** Marks only what is off: a running plugin shows nothing. */
function StateMark({ info }: { readonly info: PluginInfo }) {
  switch (info.state) {
    case 'running':
      return info.degraded ? <Status tone="warning">Degraded</Status> : null;
    case 'failed':
      return <Status tone="danger">Failed</Status>;
    case 'disabled':
      return <Status tone="off">Disabled</Status>;
    case 'starting':
      return <span className={styles.muted}>Starting...</span>;
    case 'stopping':
      return <span className={styles.muted}>Stopping...</span>;
  }
}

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
  const rows = [...plugins.values()].sort((a, b) => a.id.localeCompare(b.id));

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

  const deleteData = async (id: string): Promise<void> => {
    setDeleteBusy(true);
    try {
      const result = await deletePluginData(api, id);
      toast({
        title: `Deleted the data of ${id}`,
        description: `${String(result.droppedTables.length)} tables, ${String(result.overlayInstances)} overlay instances`,
        tone: 'success',
      });
      setDeleting(null);
    } catch (error) {
      toast({
        title: `Could not delete the data of ${id}`,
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
        <EmptyState title="No plugins">
          Put plugin folders into a plugin directory and press Rescan.
        </EmptyState>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Plugin</th>
              <th scope="col">Version</th>
              <th scope="col">State</th>
              <th scope="col">Enabled</th>
              <th scope="col">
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
                        {info.id}
                        {info.devOnly ? <Tag>Dev only</Tag> : null}
                      </span>
                    </td>
                    <td className={styles.muted}>{info.version}</td>
                    <td>
                      <StateMark info={info} />
                    </td>
                    <td>
                      <Switch
                        label={`${info.id} enabled`}
                        checked={actions.shownEnabled(info)}
                        disabled={moving}
                        onCheckedChange={(on) => {
                          void actions.run(on ? 'enable' : 'disable', info.id);
                        }}
                      />
                    </td>
                    <td>
                      <Menu
                        label={`Actions for ${info.id}`}
                        items={[
                          {
                            label: 'Reload',
                            disabled: info.state !== 'running',
                            onSelect: () => {
                              void actions.run('reload', info.id);
                            },
                          },
                          {
                            label: 'Settings',
                            onSelect: () => {
                              void navigate({
                                to: '/settings/$pluginId',
                                params: { pluginId: info.id },
                              });
                            },
                          },
                          {
                            label: 'Delete data...',
                            tone: 'danger',
                            disabled: info.enabled,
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
                        ↳ {info.error}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {actions.dialog}
      {deleting === null ? null : (
        <ConfirmDialog
          open
          title={`Delete all data of ${deleting}?`}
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
