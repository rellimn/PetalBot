import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Download, Plus, Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Catalog, Problem } from '@petalbot/flows';
import {
  Badge,
  Button,
  EmptyState,
  Spinner,
  Switch,
  useApi,
  useToast,
  useUser,
  type FlowRunSummary,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import {
  flowsKeys,
  loadCatalog,
  loadFlows,
  saveFlowSettings,
  setFlowEnabled,
  type FlowList,
  type FlowRow,
} from './api.ts';
import { useFlowsLive } from './live.ts';
import { NewFlowDialog } from './NewFlowDialog.tsx';
import { useCanEditFlows, useFlowSettings } from './rights.ts';
import { ExportDialog, ImportDialog } from './TransferDialogs.tsx';
import { triggersLabel } from './values.ts';
import styles from './flows.module.css';

const RUN_LABELS: Readonly<Record<FlowRunSummary['status'], string>> = {
  running: 'Running',
  done: 'Done',
  outcome: 'Ended early',
  error: 'Error',
  unfinished: "Didn't finish",
};
const RUN_TONES = {
  running: 'accent',
  done: 'neutral',
  outcome: 'neutral',
  error: 'danger',
  unfinished: 'warning',
} as const;

export function RunBadge({ status }: { readonly status: FlowRunSummary['status'] }) {
  return <Badge tone={RUN_TONES[status]}>{RUN_LABELS[status]}</Badge>;
}

export const formatWhen = (ms: number, seconds = false): string =>
  new Date(ms).toLocaleString(undefined, {
    dateStyle: 'short',
    timeStyle: seconds ? 'medium' : 'short',
  });

const errorsOf = (problems: readonly Problem[]) => problems.filter((p) => p.severity === 'error');

/** The catalog and the list, which most flows pages need together. */
export function useFlowsData() {
  const api = useApi();
  const catalog = useQuery({ queryKey: flowsKeys.catalog, queryFn: () => loadCatalog(api) });
  const list = useQuery({ queryKey: flowsKeys.list, queryFn: () => loadFlows(api) });
  return { catalog, list };
}

export function FlowsPage() {
  useFlowsLive();
  const user = useUser();
  const canEdit = useCanEditFlows();
  const { catalog, list } = useFlowsData();
  const [creating, setCreating] = useState<'flow' | 'subflow' | null>(null);
  const [transfer, setTransfer] = useState<'export' | 'import' | null>(null);

  let content: ReactNode;
  if (catalog.isPending || list.isPending) {
    content = <Spinner label="Loading flows" />;
  } else if (catalog.isError || list.isError) {
    content = (
      <EmptyState title="Flows could not be loaded">
        {errorText(catalog.error ?? list.error)}
      </EmptyState>
    );
  } else {
    content = <FlowTables list={list.data} catalog={catalog.data} canEdit={canEdit} />;
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Flows</h1>
        {user.role === 'owner' ? <ModsMayEdit /> : null}
        <Button
          variant="ghost"
          icon={Download}
          disabled={!list.data}
          onClick={() => {
            setTransfer('export');
          }}
        >
          Export
        </Button>
        {canEdit ? (
          <Button
            variant="ghost"
            icon={Upload}
            disabled={!list.data || !catalog.data}
            onClick={() => {
              setTransfer('import');
            }}
          >
            Import
          </Button>
        ) : null}
        {canEdit ? (
          <>
            <Button
              icon={Plus}
              disabled={!catalog.data}
              onClick={() => {
                setCreating('subflow');
              }}
            >
              New subflow
            </Button>
            <Button
              variant="primary"
              icon={Plus}
              disabled={!catalog.data}
              onClick={() => {
                setCreating('flow');
              }}
            >
              New flow
            </Button>
          </>
        ) : null}
      </header>
      {content}
      {transfer === 'export' && list.data ? (
        <ExportDialog
          list={list.data}
          onClose={() => {
            setTransfer(null);
          }}
        />
      ) : null}
      {transfer === 'import' && list.data && catalog.data ? (
        <ImportDialog
          list={list.data}
          catalog={catalog.data}
          onClose={() => {
            setTransfer(null);
          }}
        />
      ) : null}
      {creating && catalog.data ? (
        <NewFlowDialog
          kind={creating}
          catalog={catalog.data}
          variables={list.data?.variables ?? []}
          onClose={() => {
            setCreating(null);
          }}
        />
      ) : null}
    </div>
  );
}

function ModsMayEdit() {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useFlowSettings();
  const change = useMutation({
    mutationFn: (next: boolean) => saveFlowSettings(api, next),
    onSuccess: (saved) => {
      queryClient.setQueryData(flowsKeys.settings, saved);
    },
    onError: (error) => {
      toast({
        title: 'Changing the setting failed',
        description: errorText(error),
        tone: 'danger',
      });
    },
  });
  return (
    <span className={styles.setting}>
      <Switch
        label="Mods may edit flows"
        checked={change.isPending ? change.variables : settings.data?.modsMayEdit === true}
        disabled={!settings.data || change.isPending}
        onCheckedChange={(next) => {
          change.mutate(next);
        }}
      />
      <span aria-hidden>Mods may edit flows</span>
    </span>
  );
}

function FlowTables({
  list,
  catalog,
  canEdit,
}: {
  readonly list: FlowList;
  readonly catalog: Catalog;
  readonly canEdit: boolean;
}) {
  const flows = list.flows.filter((row) => row.kind === 'flow').toSorted(byName);
  const subflows = list.flows.filter((row) => row.kind === 'subflow').toSorted(byName);
  const names = new Map(list.flows.map((row) => [row.id, row.name]));
  return (
    <>
      <section aria-label="Flows" className={styles.section}>
        {flows.length === 0 ? (
          <EmptyState title="No flows yet">
            A flow starts when something happens and runs its steps in order.
          </EmptyState>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>On</th>
                <th>Name</th>
                <th>Starts when</th>
                <th>Last run</th>
                <th>Today</th>
                <th>
                  <span className={styles.hidden}>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {flows.map((row) => (
                <FlowRowView
                  key={row.id}
                  row={row}
                  trigger={triggersLabel(row.triggers, catalog, list.variables, 2)}
                  canEdit={canEdit}
                />
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section aria-label="Subflows" className={styles.section}>
        <h2>Subflows</h2>
        {subflows.length === 0 ? (
          <p className={styles.muted}>Subflows are steps you build once and run from flows.</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Takes</th>
                <th>Used by</th>
                <th>
                  <span className={styles.hidden}>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {subflows.map((row) => (
                <SubflowRowView key={row.id} row={row} names={names} />
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

const byName = (a: FlowRow, b: FlowRow): number => a.name.localeCompare(b.name);

function Notes({ row }: { readonly row: FlowRow }) {
  const errors = errorsOf(row.problems).length;
  return (
    <>
      {row.attention === null ? null : (
        <span className={styles.attention}>Needs attention: {row.attention}</span>
      )}
      {errors === 0 ? null : (
        <span className={styles.problems}>
          {errors === 1 ? '1 problem' : `${String(errors)} problems`}
        </span>
      )}
    </>
  );
}

function FlowRowView({
  row,
  trigger,
  canEdit,
}: {
  readonly row: FlowRow;
  readonly trigger: string;
  readonly canEdit: boolean;
}) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const broken = errorsOf(row.problems).length > 0;
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setFlowEnabled(api, row.id, enabled),
    onSettled: () => queryClient.invalidateQueries({ queryKey: flowsKeys.list }),
    onError: (error) => {
      toast({
        title: `Switching ${row.name} failed`,
        description: errorText(error),
        tone: 'danger',
      });
    },
  });
  const on = toggle.isPending ? toggle.variables : row.enabled;
  return (
    <tr>
      <td>
        {canEdit ? (
          <span title={broken && !row.enabled ? 'Fix the problems first' : undefined}>
            <Switch
              label={`${row.name} on`}
              checked={on}
              disabled={(broken && !row.enabled) || toggle.isPending}
              onCheckedChange={(next) => {
                toggle.mutate(next);
              }}
            />
          </span>
        ) : (
          <span className={styles.muted}>{row.enabled ? 'On' : 'Off'}</span>
        )}
      </td>
      <td>
        <div className={styles.nameCell}>
          <Link to="/flows/$flowId" params={{ flowId: row.id }} className={styles.name}>
            {row.name}
          </Link>
          <Notes row={row} />
        </div>
      </td>
      <td>
        <span className={styles.trigger}>
          <span className={styles.petal} aria-hidden />
          {trigger}
        </span>
      </td>
      <td>
        {row.lastRun ? (
          <span className={styles.lastRun}>
            <RunBadge status={row.lastRun.status} />
            <span className={styles.muted}>{formatWhen(row.lastRun.startedAt)}</span>
          </span>
        ) : (
          <span className={styles.muted}>Never</span>
        )}
      </td>
      <td>
        <span className={styles.today}>
          {row.runsToday}
          {row.skippedToday > 0 ? (
            <span className={styles.muted}>skipped today: {row.skippedToday}</span>
          ) : null}
        </span>
      </td>
      <td className={styles.actions}>
        <Link to="/flows/$flowId" params={{ flowId: row.id }} className={styles.open}>
          Open
        </Link>
      </td>
    </tr>
  );
}

function SubflowRowView({
  row,
  names,
}: {
  readonly row: FlowRow;
  readonly names: ReadonlyMap<string, string>;
}) {
  const inputs = row.inputs.map((input) => `${input.name}: ${input.type}`);
  return (
    <tr>
      <td>
        <div className={styles.nameCell}>
          <Link to="/flows/$flowId" params={{ flowId: row.id }} className={styles.name}>
            {row.name}
          </Link>
          <Notes row={row} />
        </div>
      </td>
      <td>
        {inputs.length === 0 ? (
          <span className={styles.muted}>Nothing</span>
        ) : (
          <span className={styles.inline}>
            {inputs.map((input) => (
              <code key={input} className={styles.code}>
                {input}
              </code>
            ))}
          </span>
        )}
      </td>
      <td>
        {row.usedBy.length === 0 ? (
          <span className={styles.muted}>No flow</span>
        ) : (
          <span className={styles.inline}>
            {row.usedBy.map((id) => (
              <Link key={id} to="/flows/$flowId" params={{ flowId: id }}>
                {names.get(id) ?? id}
              </Link>
            ))}
          </span>
        )}
      </td>
      <td className={styles.actions}>
        <Link to="/flows/$flowId" params={{ flowId: row.id }} className={styles.open}>
          Open
        </Link>
      </td>
    </tr>
  );
}
