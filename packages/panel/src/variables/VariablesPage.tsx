import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { variableType, type Variable } from '@petalbot/flows';
import {
  Button,
  FilterInput,
  EmptyState,
  Input,
  LoadFailed,
  Select,
  SortHeader,
  Spinner,
  Table,
  Tabs,
  Toggletip,
  sortRows,
  typeLabel,
  useApi,
  sameValue,
  useSort,
  usePermissionsLoaded,
} from '@petalbot/ui-sdk';
import {
  flowsKeys,
  loadVariableValues,
  type FlowList,
  type VariableRow,
  type VariableValues,
  type ViewerValue,
} from '../flows/api.ts';
import { useFlowsData } from '../flows/FlowsPage.tsx';
import { useFlowsLive } from '../flows/live.ts';
import { useCanEditVariables } from '../flows/rights.ts';
import flowStyles from '../flows/flows.module.css';
import { RowMenu } from './RowMenu.tsx';
import { SetValueDialog } from './SetValueDialog.tsx';
import { ValueEdit } from './ValueEdit.tsx';
import { VariableDialog } from './VariableDialog.tsx';
import { shownValue } from './values.ts';
import styles from './variables.module.css';
import { PageHeader } from '../shell/PageHeader.tsx';

const PAGE = 50;

const viewerRows = (page: VariableValues): readonly ViewerValue[] =>
  page.scope === 'viewer' ? page.values : [];

type GlobalSort = 'name' | 'value' | 'type';
// Value holds numbers, yes/no and text at once: A-Z first (numbers, then no/yes, then text).
const GLOBAL_FIRST = { name: 'asc', value: 'asc', type: 'asc' } as const;
type ViewerSort = 'viewer' | 'value';

export function VariablesPage() {
  useFlowsLive();
  const canEdit = useCanEditVariables();
  // The note waits for the grants, so it doesn't flash before they arrive.
  const permissionsLoaded = usePermissionsLoaded();
  const { list } = useFlowsData();
  const [tab, setTab] = useState<'global' | 'viewer'>('global');
  const [editing, setEditing] = useState<Variable | 'new' | null>(null);
  /** The per-viewer variable shown; the first one when unset. */
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const usedByNames = (row: VariableRow | undefined) => [
    ...(row?.usedBy ?? []).map((id) => list.data?.flows.find((f) => f.id === id)?.name ?? id),
    ...(row?.usedByPlugins ?? []),
  ];

  const newVariable = () => {
    setEditing('new');
  };
  const panel = (scope: 'global' | 'viewer'): ReactNode => {
    if (list.isPending) return <Spinner label="Loading variables" />;
    if (list.data === undefined) {
      return (
        <LoadFailed
          what="variables"
          onRetry={() => {
            void list.refetch();
          }}
        />
      );
    }
    const variables = list.data.variables.filter((v) => v.scope === scope);
    return scope === 'global' ? (
      <GlobalTable
        variables={variables}
        list={list.data}
        canEdit={canEdit}
        onEdit={setEditing}
        onNew={newVariable}
      />
    ) : (
      <ViewerValues
        variables={variables}
        list={list.data}
        canEdit={canEdit}
        onEdit={setEditing}
        chosen={chosen}
        onChoose={setChosen}
      />
    );
  };

  return (
    <div className={flowStyles.page}>
      <PageHeader title="Variables" pinKey="/variables">
        {canEdit ? (
          <Button variant="primary" icon={Plus} onClick={newVariable}>
            New variable
          </Button>
        ) : null}
      </PageHeader>
      {canEdit || !permissionsLoaded ? null : (
        <p className={styles.permissionNote}>
          Mods can't edit variables.
          <Toggletip label="About editing variables">
            Only the owner can change this, under <a href="/admin/permissions">Permissions</a>.
          </Toggletip>
        </p>
      )}
      <Tabs
        label="Scope"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'global', label: 'Global', content: panel('global') },
          { value: 'viewer', label: 'Per viewer', content: panel('viewer') },
        ]}
      />
      {editing === null ? null : (
        <VariableDialog
          {...(editing === 'new'
            ? {
                defaultScope: tab,
                onCreated: (variable: Variable) => {
                  setTab(variable.scope);
                  setChosen(variable.id);
                },
              }
            : {
                variable: editing,
                modsMayUse:
                  list.data?.variables.find((v) => v.id === editing.id)?.modsMayUse ?? true,
                usedBy: usedByNames(list.data?.variables.find((v) => v.id === editing.id)),
              })}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function UsedBy({ variable, list }: { readonly variable: VariableRow; readonly list: FlowList }) {
  if (variable.usedBy.length === 0 && variable.usedByPlugins.length === 0) {
    return <span className={flowStyles.muted}>No flow</span>;
  }
  return (
    <span className={flowStyles.inline}>
      {variable.usedBy.map((id) => (
        <Link key={id} to="/flows/$flowId" params={{ flowId: id }}>
          {list.flows.find((row) => row.id === id)?.name ?? id}
        </Link>
      ))}
      {variable.usedByPlugins.map((label) => (
        <span key={label}>{label}</span>
      ))}
    </span>
  );
}

function GlobalTable({
  variables,
  list,
  canEdit,
  onEdit,
  onNew,
}: {
  readonly variables: readonly VariableRow[];
  readonly list: FlowList;
  readonly canEdit: boolean;
  readonly onEdit: (variable: Variable) => void;
  readonly onNew: () => void;
}) {
  const api = useApi();
  const [filter, setFilter] = useState('');
  const { sort, toggle } = useSort<GlobalSort>({ key: 'name', dir: 'asc' }, GLOBAL_FIRST);
  // The same queries the value cells read, so sorting by value needs no requests of its own.
  const loaded = useQueries({
    queries: variables.map((variable) => ({
      queryKey: flowsKeys.values(variable.id, ''),
      queryFn: () => loadVariableValues(api, variable.id),
    })),
  });
  const valueOf = new Map(
    variables.map((variable, index) => {
      const data = loaded[index]?.data;
      return [variable.id, data?.scope === 'global' ? data.value : undefined];
    }),
  );
  if (variables.length === 0) {
    return (
      <EmptyState
        title="No global variables"
        {...(canEdit
          ? {
              action: (
                <Button icon={Plus} onClick={onNew}>
                  New variable
                </Button>
              ),
            }
          : {})}
      >
        A variable keeps a value between runs, like a raid counter.
      </EmptyState>
    );
  }
  const needle = filter.trim().toLowerCase();
  // By name first, so ties in the chosen column stay in name order.
  const shown = sortRows(
    sortRows(
      variables.filter((variable) => variable.name.toLowerCase().includes(needle)),
      (variable) => variable.name,
      'asc',
    ),
    (variable) => {
      if (sort.key === 'name') return variable.name;
      if (sort.key === 'type') return typeLabel(variableType(variable.type));
      const value = valueOf.get(variable.id);
      return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'
        ? value
        : undefined;
    },
    sort.dir,
  );
  return (
    <>
      <FilterInput label="Filter variables" value={filter} onChange={setFilter} />
      {shown.length === 0 ? (
        <EmptyState title="No matches">No variable matches &quot;{filter.trim()}&quot;.</EmptyState>
      ) : (
        // Narrow (a phone): name, value and actions only; the rest is in Edit definition.
        <div className={styles.tableArea}>
          <Table label="Global variables">
            <thead>
              <tr>
                <SortHeader label="Name" sortKey="name" sort={sort} onSort={toggle} />
                <SortHeader
                  label="Value"
                  sortKey="value"
                  sort={sort}
                  onSort={toggle}
                  className={styles.valueColumn}
                />
                <SortHeader
                  label="Type"
                  sortKey="type"
                  sort={sort}
                  onSort={toggle}
                  className={styles.secondary}
                />
                <th className={styles.secondary}>Default</th>
                <th className={styles.secondary}>Reset when live</th>
                <th className={styles.secondary}>Used by</th>
                {canEdit ? (
                  <th data-actions>
                    <span className={flowStyles.hidden}>Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {shown.map((variable) => (
                <tr key={variable.id}>
                  <td>
                    <span className={flowStyles.token}>vars.{variable.name}</span>
                  </td>
                  <td>
                    <GlobalValue variable={variable} canEdit={canEdit} />
                  </td>
                  <td className={[styles.secondary, flowStyles.muted].join(' ')}>
                    {typeLabel(variableType(variable.type))}
                  </td>
                  <td className={styles.secondary}>{shownValue(variable.default)}</td>
                  <td className={styles.secondary}>{variable.resetOnLive ? 'yes' : 'no'}</td>
                  <td className={styles.secondary}>
                    <UsedBy variable={variable} list={list} />
                  </td>
                  {canEdit ? (
                    <td data-actions>
                      <RowMenu variable={variable} list={list} onEdit={onEdit} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}

function GlobalValue({
  variable,
  canEdit,
}: {
  readonly variable: Variable;
  readonly canEdit: boolean;
}) {
  const api = useApi();
  const values = useQuery({
    queryKey: flowsKeys.values(variable.id, ''),
    queryFn: () => loadVariableValues(api, variable.id),
  });
  const value = values.data?.scope === 'global' ? values.data.value : undefined;
  if (values.isPending) return <span className={flowStyles.muted}>...</span>;
  if (values.data === undefined) {
    return (
      <span className={flowStyles.muted} title="Couldn't load the value">
        -
      </span>
    );
  }
  return canEdit ? (
    <ValueEdit
      variable={variable}
      value={value}
      label={variable.name}
      onSaved={() => {
        void values.refetch();
      }}
    />
  ) : (
    <span>{shownValue(value)}</span>
  );
}

function ViewerValues({
  variables,
  list,
  canEdit,
  onEdit,
  chosen,
  onChoose,
}: {
  readonly variables: readonly VariableRow[];
  readonly list: FlowList;
  readonly canEdit: boolean;
  readonly onEdit: (variable: Variable) => void;
  readonly chosen: string | undefined;
  readonly onChoose: (id: string) => void;
}) {
  const api = useApi();
  const [setting, setSetting] = useState(false);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const variable = variables.find((v) => v.id === chosen) ?? variables[0];
  // Numbers start highest first, the rest A-Z; the server sorts (the list is paged).
  const { sort, toggle } = useSort<ViewerSort>(
    { key: 'viewer', dir: 'asc' },
    { viewer: 'asc', value: variable?.type === 'number' ? 'desc' : 'asc' },
    // Another variable starts in its own natural order.
    variable?.id,
  );
  const sorted = sort.key !== 'viewer' || sort.dir !== 'asc';
  useEffect(() => {
    const next = search.trim();
    // Only a changed search drops the loaded pages (this also runs once when the table opens).
    if (next === debounced) return;
    const timer = setTimeout(() => {
      setDebounced(next);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [search, debounced]);
  // Pages per variable, search and sort: a refresh refetches every loaded page in place, and a
  // page that arrives after the variable, search or sort changed lands in its own list (a new
  // sort starts at the first page).
  const base = flowsKeys.values(variable?.id ?? '', debounced);
  const values = useInfiniteQuery({
    queryKey: [...base, 'pages', ...(sorted ? [sort.key, sort.dir] : [])],
    queryFn: ({ pageParam }) =>
      loadVariableValues(api, variable?.id ?? '', {
        ...(debounced === '' ? {} : { search: debounced }),
        ...(pageParam === 0 ? {} : { offset: pageParam }),
        ...(sorted ? { sort: sort.key, dir: sort.dir } : {}),
      }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      viewerRows(last).length === PAGE
        ? pages.reduce((sum, page) => sum + viewerRows(page).length, 0)
        : undefined,
    enabled: variable !== undefined,
    // A new sort keeps the rows (and the focused header) until the new order arrives; another
    // variable or search doesn't show the old one's rows.
    placeholderData: (previous, previousQuery) =>
      sameValue(previousQuery?.queryKey.slice(0, base.length), [...base]) ? previous : undefined,
  });
  if (variable === undefined) {
    return (
      <EmptyState title="No per-viewer variables">
        A per-viewer variable keeps one value for each viewer, like hugs given.
      </EmptyState>
    );
  }
  const rows = values.data?.pages.flatMap(viewerRows) ?? [];
  const loadMore = () => {
    // The loaded rows stay when a page fails; the retry asks for the same page again.
    if (!values.isFetchingNextPage) void values.fetchNextPage();
  };
  const openSetValue = () => {
    setSetting(true);
  };

  let content: ReactNode;
  if (values.isPending) content = <Spinner label="Loading values" />;
  else if (values.data === undefined) {
    content = (
      <LoadFailed
        what="values"
        onRetry={() => {
          void values.refetch();
        }}
      />
    );
  } else if (rows.length === 0 && debounced !== '') {
    content = (
      <EmptyState title="No matches">No viewer matches &quot;{debounced}&quot;.</EmptyState>
    );
  } else if (rows.length === 0) {
    content = (
      <EmptyState
        title="No values yet"
        {...(canEdit
          ? {
              action: (
                <Button icon={Plus} onClick={openSetValue}>
                  Set a value
                </Button>
              ),
            }
          : {})}
      >
        Values appear when flows set them for viewers.
      </EmptyState>
    );
  } else {
    content = (
      <>
        <div className={styles.tableArea}>
          <Table label="Values">
            <thead>
              <tr>
                <SortHeader label="Viewer" sortKey="viewer" sort={sort} onSort={toggle} />
                <th>Platform</th>
                <th>User id</th>
                <SortHeader
                  label="Value"
                  sortKey="value"
                  sort={sort}
                  onSort={toggle}
                  className={styles.valueColumn}
                />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.platform}:${row.userId}`}>
                  <td>{row.displayName}</td>
                  <td>{row.platform}</td>
                  <td className={flowStyles.muted}>{row.userId}</td>
                  <td>
                    {canEdit ? (
                      <ValueEdit
                        variable={variable}
                        value={row.value}
                        viewer={row}
                        label={`${row.displayName}'s ${variable.name}`}
                        onSaved={() => {
                          void values.refetch();
                        }}
                      />
                    ) : (
                      shownValue(row.value)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        {values.isFetchNextPageError ? (
          <LoadFailed
            what="more values"
            onRetry={() => {
              loadMore();
            }}
          />
        ) : values.hasNextPage ? (
          <span>
            <Button
              size="sm"
              variant="ghost"
              loading={values.isFetchingNextPage}
              onClick={() => {
                loadMore();
              }}
            >
              Load more
            </Button>
          </span>
        ) : null}
      </>
    );
  }

  return (
    <>
      <div className={styles.toolbar}>
        <Select
          aria-label="Variable"
          options={variables.map((v) => ({ value: v.id, label: `vars.${v.name}` }))}
          value={variable.id}
          onChange={(event) => {
            onChoose(event.target.value);
          }}
        />
        <Input
          type="search"
          aria-label="Search viewers"
          placeholder="Search viewers"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
        <span className={flowStyles.muted}>
          {typeLabel(variableType(variable.type))}, default {shownValue(variable.default)}
        </span>
        {variable.usedBy.length === 0 && variable.usedByPlugins.length === 0 ? (
          <span className={flowStyles.muted}>Not used by any flow</span>
        ) : (
          <>
            <span className={flowStyles.muted}>Used by</span>
            <UsedBy variable={variable} list={list} />
          </>
        )}
        {canEdit ? (
          <Button size="sm" icon={Plus} onClick={openSetValue}>
            Set a value
          </Button>
        ) : null}
        {canEdit ? <RowMenu variable={variable} list={list} onEdit={onEdit} /> : null}
      </div>
      {setting ? (
        <SetValueDialog
          variable={variable}
          onSaved={() => {
            void values.refetch();
          }}
          onClose={() => {
            setSetting(false);
          }}
        />
      ) : null}
      {content}
    </>
  );
}
