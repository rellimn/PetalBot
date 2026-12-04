import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { paramType, type Catalog, type Problem } from '@petalbot/flows';
import {
  icons,
  Button,
  FilterInput,
  EmptyState,
  LoadFailed,
  Menu,
  SortHeader,
  Spinner,
  Status,
  Switch,
  Table,
  Tag,
  Time,
  Toggletip,
  sortRows,
  typeLabel,
  useApi,
  useSort,
  useToast,
  type FlowRunSummary,
  type MenuItem,
  type SortState,
  usePermissionsLoaded,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import {
  flowsKeys,
  loadCatalog,
  loadFlows,
  setFlowEnabled,
  type FlowList,
  type FlowRow,
} from './api.ts';
import { useFlowsLive } from './live.ts';
import { FlowRowMenu } from './FlowRowMenu.tsx';
import { NewFlowDialog } from './NewFlowDialog.tsx';
import { useCanEditFlows } from './rights.ts';
import { ExportDialog, ImportDialog } from './TransferDialogs.tsx';
import { triggersLabel } from './values.ts';
import styles from './flows.module.css';
import { PageHeader } from '../shell/PageHeader.tsx';

const RUN_LABELS: Readonly<Record<FlowRunSummary['status'], string>> = {
  running: 'Running',
  done: 'Done',
  outcome: 'Ended early',
  error: 'Error',
  unfinished: "Didn't finish",
};
/** Errors and unfinished runs are marked; a running run is tagged; finished ones are plain text. */
export function RunBadge({ status }: { readonly status: FlowRunSummary['status'] }) {
  switch (status) {
    case 'error':
      return <Status tone="danger">{RUN_LABELS[status]}</Status>;
    case 'unfinished':
      return <Status tone="warning">{RUN_LABELS[status]}</Status>;
    case 'running':
      return <Tag>{RUN_LABELS[status]}</Tag>;
    case 'done':
    case 'outcome':
      return <>{RUN_LABELS[status]}</>;
  }
}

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
  const canEdit = useCanEditFlows();
  // The note waits for the grants, so it doesn't flash before they arrive.
  const permissionsLoaded = usePermissionsLoaded();
  const { catalog, list } = useFlowsData();
  const [creating, setCreating] = useState<'flow' | 'subflow' | null>(null);
  const [transfer, setTransfer] = useState<'export' | 'import' | null>(null);

  let content: ReactNode;
  if (catalog.isPending || list.isPending) {
    content = <Spinner label="Loading flows" />;
  } else if (catalog.data === undefined || list.data === undefined) {
    // Only without data: a failed background refresh keeps what the page shows.
    content = (
      <LoadFailed
        what="flows"
        onRetry={() => {
          if (catalog.data === undefined) void catalog.refetch();
          if (list.data === undefined) void list.refetch();
        }}
      />
    );
  } else {
    content = (
      <FlowTables
        list={list.data}
        catalog={catalog.data}
        canEdit={canEdit}
        onNew={() => {
          setCreating('flow');
        }}
      />
    );
  }

  const more: MenuItem[] = [
    ...(canEdit
      ? [
          {
            label: 'New subflow',
            disabled: !catalog.data,
            onSelect: () => {
              setCreating('subflow');
            },
          },
          {
            label: 'Import...',
            disabled: !list.data || !catalog.data,
            onSelect: () => {
              setTransfer('import');
            },
          },
        ]
      : []),
    {
      label: 'Export...',
      disabled: !list.data,
      onSelect: () => {
        setTransfer('export');
      },
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader title="Flows" pinKey="/flows">
        <Menu label="More flow actions" items={more} />
        {canEdit ? (
          <Button
            variant="primary"
            icon={icons.Add}
            disabled={!catalog.data}
            onClick={() => {
              setCreating('flow');
            }}
          >
            New flow
          </Button>
        ) : null}
      </PageHeader>
      {canEdit || !permissionsLoaded ? null : <FlowsPermissionNote />}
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

function FlowTables({
  list,
  catalog,
  canEdit,
  onNew,
}: {
  readonly list: FlowList;
  readonly catalog: Catalog;
  readonly canEdit: boolean;
  readonly onNew: () => void;
}) {
  const [filter, setFilter] = useState('');
  // Kept here, so starting or clearing a filter keeps the order.
  const flowSort = useSort<FlowSort>({ key: 'name', dir: 'asc' }, FLOW_FIRST);
  const subflowSort = useSort<'name'>({ key: 'name', dir: 'asc' }, { name: 'asc' });
  const needle = filter.trim().toLowerCase();
  const matches = (row: FlowRow) => row.name.toLowerCase().includes(needle);
  const byName = (rows: readonly FlowRow[]) => sortRows(rows, (row) => row.name, 'asc');
  const flows = sortRows(
    byName(list.flows.filter((row) => row.kind === 'flow')),
    (row) => flowSortValue(row, flowSort.sort.key),
    flowSort.sort.dir,
  );
  const subflows = sortRows(
    byName(list.flows.filter((row) => row.kind === 'subflow')),
    (row) => row.name,
    subflowSort.sort.dir,
  );
  const names = new Map(list.flows.map((row) => [row.id, row.name]));
  const filterBox =
    list.flows.length === 0 ? null : (
      <FilterInput label="Filter flows" value={filter} onChange={setFilter} />
    );
  if (needle !== '') {
    // While filtering: only the sections with matches, or one "No matches".
    const shownFlows = flows.filter(matches);
    const shownSubflows = subflows.filter(matches);
    return (
      <>
        {filterBox}
        {shownFlows.length === 0 && shownSubflows.length === 0 ? (
          <EmptyState title="No matches">No flow matches &quot;{filter.trim()}&quot;.</EmptyState>
        ) : null}
        {shownFlows.length === 0 ? null : (
          <section className={styles.section}>
            <FlowsTable
              rows={shownFlows}
              list={list}
              catalog={catalog}
              canEdit={canEdit}
              sort={flowSort.sort}
              onSort={flowSort.toggle}
            />
          </section>
        )}
        {shownSubflows.length === 0 ? null : (
          <section className={styles.section}>
            <h2>Subflows</h2>
            <SubflowsTable
              rows={shownSubflows}
              names={names}
              list={list}
              canEdit={canEdit}
              sort={subflowSort.sort}
              onSort={subflowSort.toggle}
            />
          </section>
        )}
      </>
    );
  }
  return (
    <>
      {filterBox}
      <section className={styles.section}>
        {flows.length === 0 ? (
          <EmptyState
            title="No flows yet"
            {...(canEdit
              ? {
                  action: (
                    <Button icon={icons.Add} onClick={onNew}>
                      New flow
                    </Button>
                  ),
                }
              : {})}
          >
            A flow starts when something happens and runs its steps in order.
          </EmptyState>
        ) : (
          <FlowsTable
            rows={flows}
            list={list}
            catalog={catalog}
            canEdit={canEdit}
            sort={flowSort.sort}
            onSort={flowSort.toggle}
          />
        )}
      </section>
      <section className={styles.section}>
        <h2>Subflows</h2>
        {subflows.length === 0 ? (
          <EmptyState title="No subflows yet">
            Subflows are steps you build once and run from flows.
          </EmptyState>
        ) : (
          <SubflowsTable
            rows={subflows}
            names={names}
            list={list}
            canEdit={canEdit}
            sort={subflowSort.sort}
            onSort={subflowSort.toggle}
          />
        )}
      </section>
    </>
  );
}

function FlowsTable({
  rows,
  list,
  catalog,
  canEdit,
  sort,
  onSort,
}: {
  readonly rows: readonly FlowRow[];
  readonly list: FlowList;
  readonly catalog: Catalog;
  readonly canEdit: boolean;
  readonly sort: SortState<FlowSort>;
  readonly onSort: (key: FlowSort) => void;
}) {
  return (
    <Table label="Flows">
      <thead>
        <tr>
          <th>On</th>
          <SortHeader label="Name" sortKey="name" sort={sort} onSort={onSort} />
          <th>Starts when</th>
          <SortHeader label="Last run" sortKey="lastRun" sort={sort} onSort={onSort} />
          <SortHeader label="Today" sortKey="today" sort={sort} onSort={onSort} numeric />
          <th data-actions>
            <span className={styles.hidden}>Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <FlowRowView
            key={row.id}
            row={row}
            list={list}
            trigger={triggersLabel(row.triggers, catalog, list.variables, 2)}
            canEdit={canEdit}
          />
        ))}
      </tbody>
    </Table>
  );
}

function SubflowsTable({
  rows,
  names,
  list,
  canEdit,
  sort,
  onSort,
}: {
  readonly rows: readonly FlowRow[];
  readonly names: ReadonlyMap<string, string>;
  readonly list: FlowList;
  readonly canEdit: boolean;
  readonly sort: SortState<'name'>;
  readonly onSort: (key: 'name') => void;
}) {
  return (
    <Table label="Subflows">
      <thead>
        <tr>
          <SortHeader label="Name" sortKey="name" sort={sort} onSort={onSort} />
          <th>Takes</th>
          <th>Used by</th>
          <th data-actions>
            <span className={styles.hidden}>Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <SubflowRowView key={row.id} row={row} names={names} list={list} canEdit={canEdit} />
        ))}
      </tbody>
    </Table>
  );
}

type FlowSort = 'name' | 'lastRun' | 'today';
const FLOW_FIRST = { name: 'asc', lastRun: 'desc', today: 'desc' } as const;

/** What a flows column sorts by; a flow that never ran has no last run (last either way). */
const flowSortValue = (row: FlowRow, key: FlowSort): string | number | undefined =>
  key === 'name' ? row.name : key === 'lastRun' ? row.lastRun?.startedAt : row.runsToday;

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
  list,
  trigger,
  canEdit,
}: {
  readonly row: FlowRow;
  readonly list: FlowList;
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
          <icons.Triangle aria-hidden className={styles.markTrigger} />
          {trigger}
        </span>
      </td>
      <td>
        {row.lastRun ? (
          <span className={styles.lastRun}>
            <RunBadge status={row.lastRun.status} />
            <span className={styles.muted}>
              <Time at={row.lastRun.startedAt} />
            </span>
          </span>
        ) : (
          <span className={[styles.lastRun, styles.muted].join(' ')}>Never</span>
        )}
      </td>
      <td data-numeric>
        <span className={styles.today}>
          {row.runsToday}
          {row.skippedToday > 0 ? (
            <span className={styles.muted}>skipped today: {row.skippedToday}</span>
          ) : null}
        </span>
      </td>
      <td data-actions>
        <FlowRowMenu row={row} list={list} canEdit={canEdit} />
      </td>
    </tr>
  );
}

function SubflowRowView({
  row,
  names,
  list,
  canEdit,
}: {
  readonly row: FlowRow;
  readonly names: ReadonlyMap<string, string>;
  readonly list: FlowList;
  readonly canEdit: boolean;
}) {
  const inputs = row.inputs.map((input) => `${input.name}: ${typeLabel(paramType(input.type))}`);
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
      <td data-actions>
        <FlowRowMenu row={row} list={list} canEdit={canEdit} />
      </td>
    </tr>
  );
}

/** Why mods see flows read-only: said once, on the Flows list and on a flow's page. */
export function FlowsPermissionNote() {
  return (
    <p className={styles.permissionNote}>
      Mods can't edit flows.
      <Toggletip label="About editing flows">
        Only the owner can change this, under <a href="/admin/permissions">Permissions</a>.
      </Toggletip>
    </p>
  );
}
