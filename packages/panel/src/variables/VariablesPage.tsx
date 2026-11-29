import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { variableType, type Variable } from '@petalbot/flows';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Select,
  Spinner,
  typeLabel,
  useApi,
  useToast,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import {
  deleteVariable,
  flowsKeys,
  loadVariableValues,
  writeVariableValue,
  type FlowList,
  type VariableRow,
  type ViewerValue,
} from '../flows/api.ts';
import { useFlowsData } from '../flows/FlowsPage.tsx';
import { useFlowsLive } from '../flows/live.ts';
import { useCanEditVariables } from '../flows/rights.ts';
import flowStyles from '../flows/flows.module.css';
import { InUseDialog } from '../flows/InUseDialog.tsx';
import { SetValueDialog } from './SetValueDialog.tsx';
import { VariableDialog } from './VariableDialog.tsx';
import styles from './variables.module.css';
import { PageHeader } from '../shell/PageHeader.tsx';

const PAGE = 50;

const shownValue = (value: unknown): string =>
  typeof value === 'boolean'
    ? value
      ? 'yes'
      : 'no'
    : typeof value === 'number' || typeof value === 'string'
      ? String(value)
      : '';

export function VariablesPage() {
  useFlowsLive();
  const canEdit = useCanEditVariables();
  const { list } = useFlowsData();
  const [tab, setTab] = useState<'global' | 'viewer'>('global');
  const [editing, setEditing] = useState<Variable | 'new' | null>(null);
  /** The per-viewer variable shown; the first one when unset. */
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const usedByNames = (row: VariableRow | undefined) => [
    ...(row?.usedBy ?? []).map((id) => list.data?.flows.find((f) => f.id === id)?.name ?? id),
    ...(row?.usedByPlugins ?? []),
  ];

  let content: ReactNode;
  if (list.isPending) content = <Spinner label="Loading variables" />;
  else if (list.isError) {
    content = (
      <EmptyState title="Variables could not be loaded">{errorText(list.error)}</EmptyState>
    );
  } else {
    const variables = list.data.variables.filter((v) => v.scope === tab);
    content =
      tab === 'global' ? (
        <GlobalTable variables={variables} list={list.data} canEdit={canEdit} onEdit={setEditing} />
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
  }

  return (
    <div className={flowStyles.page}>
      <PageHeader title="Variables" pinKey="/variables">
        {canEdit ? (
          <Button
            variant="primary"
            icon={Plus}
            onClick={() => {
              setEditing('new');
            }}
          >
            New variable
          </Button>
        ) : null}
      </PageHeader>
      {canEdit ? null : (
        <p className={flowStyles.muted}>Mods can't edit variables (Admin &gt; Permissions).</p>
      )}
      <div role="tablist" aria-label="Scope" className={styles.tabs}>
        {(['global', 'viewer'] as const).map((scope) => (
          <button
            key={scope}
            type="button"
            role="tab"
            aria-selected={tab === scope}
            className={styles.tab}
            onClick={() => {
              setTab(scope);
            }}
          >
            {scope === 'global' ? 'Global' : 'Per viewer'}
          </button>
        ))}
      </div>
      {content}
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
}: {
  readonly variables: readonly VariableRow[];
  readonly list: FlowList;
  readonly canEdit: boolean;
  readonly onEdit: (variable: Variable) => void;
}) {
  if (variables.length === 0) {
    return (
      <EmptyState title="No global variables">
        A variable keeps a value between runs, like a raid counter.
      </EmptyState>
    );
  }
  return (
    <table className={flowStyles.table}>
      <thead>
        <tr>
          <th>Name</th>
          <th>Type</th>
          <th>Value</th>
          <th>Default</th>
          <th>Reset when live</th>
          <th>Used by</th>
          <th>
            <span className={flowStyles.hidden}>Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {variables.map((variable) => (
          <tr key={variable.id}>
            <td>
              <span className={flowStyles.token}>vars.{variable.name}</span>
            </td>
            <td className={flowStyles.muted}>{typeLabel(variableType(variable.type))}</td>
            <td>
              <GlobalValue variable={variable} canEdit={canEdit} />
            </td>
            <td>{shownValue(variable.default)}</td>
            <td>{variable.resetOnLive ? 'yes' : 'no'}</td>
            <td>
              <UsedBy variable={variable} list={list} />
            </td>
            <td className={flowStyles.actions}>
              {canEdit ? <RowActions variable={variable} list={list} onEdit={onEdit} /> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RowActions({
  variable,
  list,
  onEdit,
}: {
  readonly variable: VariableRow;
  readonly list: FlowList;
  readonly onEdit: (variable: Variable) => void;
}) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const users = variable.usedBy.map((id) => ({
    id,
    name: list.flows.find((row) => row.id === id)?.name ?? id,
  }));
  const remove = async () => {
    setBusy(true);
    try {
      await deleteVariable(api, variable.id);
      setConfirm(false);
      void queryClient.invalidateQueries({ queryKey: flowsKeys.all });
    } catch (error) {
      setConfirm(false);
      toast({
        title: `${variable.name} can't be deleted`,
        description: errorText(error),
        tone: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className={flowStyles.inline}>
      <IconButton
        size="sm"
        variant="ghost"
        icon={Pencil}
        label={`Change ${variable.name}`}
        onClick={() => {
          onEdit(variable);
        }}
      />
      <IconButton
        size="sm"
        variant="ghost"
        icon={Trash2}
        label={`Delete ${variable.name}`}
        onClick={() => {
          setConfirm(true);
        }}
      />
      {confirm && (users.length > 0 || variable.usedByPlugins.length > 0) ? (
        <InUseDialog
          name={variable.name}
          users={users}
          others={variable.usedByPlugins}
          onClose={() => {
            setConfirm(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={confirm && users.length === 0 && variable.usedByPlugins.length === 0}
        title={`Delete ${variable.name}?`}
        message="The variable and all its values are deleted."
        confirmLabel="Delete"
        tone="danger"
        busy={busy}
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => {
          setConfirm(false);
        }}
      />
    </span>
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
  return canEdit ? (
    <ValueEditor
      variable={variable}
      value={value}
      label={`${variable.name} value`}
      onSaved={() => {
        void values.refetch();
      }}
    />
  ) : (
    <span>{shownValue(value)}</span>
  );
}

/** Edits a value in place; saved on Enter or when leaving the field. */
function ValueEditor({
  variable,
  value,
  label,
  viewer,
  onSaved,
}: {
  readonly variable: Variable;
  readonly value: unknown;
  readonly label: string;
  readonly viewer?: ViewerValue;
  readonly onSaved: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const write = async (next: number | string | boolean) => {
    try {
      await writeVariableValue(
        api,
        variable.id,
        next,
        viewer && {
          platform: viewer.platform,
          userId: viewer.userId,
          displayName: viewer.displayName,
        },
      );
      onSaved();
    } catch (error) {
      toast({ title: 'Saving the value failed', description: errorText(error), tone: 'danger' });
    }
  };
  if (variable.type === 'yesno') {
    return (
      <Select
        aria-label={label}
        options={[
          { value: 'yes', label: 'yes' },
          { value: 'no', label: 'no' },
        ]}
        value={value === true ? 'yes' : 'no'}
        onChange={(event) => {
          void write(event.target.value === 'yes');
        }}
      />
    );
  }
  const commit = () => {
    if (draft === null) return;
    // An emptied number field means "no change", not 0.
    if (variable.type === 'number' && draft.trim() === '') {
      setDraft(null);
      return;
    }
    const next = variable.type === 'number' ? Number(draft) : draft;
    setDraft(null);
    if (next !== value && !(typeof next === 'number' && Number.isNaN(next))) void write(next);
  };
  return (
    <Input
      aria-label={label}
      className={styles.valueInput}
      type={variable.type === 'number' ? 'number' : 'text'}
      value={draft ?? shownValue(value)}
      onFocus={() => {
        setDraft(shownValue(value));
      }}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
        if (event.key === 'Escape') setDraft(null);
      }}
    />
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
  const [more, setMore] = useState<readonly ViewerValue[]>([]);
  const variable = variables.find((v) => v.id === chosen) ?? variables[0];
  useEffect(() => {
    const next = search.trim();
    // Only a changed search drops the loaded pages (this also runs once when the table opens).
    if (next === debounced) return;
    const timer = setTimeout(() => {
      setDebounced(next);
      setMore([]);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [search, debounced]);
  const values = useQuery({
    queryKey: flowsKeys.values(variable?.id ?? '', debounced),
    queryFn: () =>
      loadVariableValues(api, variable?.id ?? '', debounced === '' ? {} : { search: debounced }),
    enabled: variable !== undefined,
  });
  // A refreshed first page invalidates the pages loaded after it (rows shift).
  const [pageAt, setPageAt] = useState(values.dataUpdatedAt);
  if (pageAt !== values.dataUpdatedAt) {
    setPageAt(values.dataUpdatedAt);
    setMore([]);
  }
  if (variable === undefined) {
    return (
      <EmptyState title="No per-viewer variables">
        A per-viewer variable keeps one value for each viewer, like hugs given.
      </EmptyState>
    );
  }
  const first = values.data?.scope === 'viewer' ? values.data.values : [];
  const rows = [...first, ...more];
  const loadMore = async () => {
    const page = await loadVariableValues(api, variable.id, {
      ...(debounced === '' ? {} : { search: debounced }),
      offset: rows.length,
    });
    if (page.scope === 'viewer') setMore([...more, ...page.values]);
  };
  return (
    <>
      <div className={styles.toolbar}>
        <Select
          aria-label="Variable"
          options={variables.map((v) => ({ value: v.id, label: `vars.${v.name}` }))}
          value={variable.id}
          onChange={(event) => {
            onChoose(event.target.value);
            setMore([]);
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
        <span className={flowStyles.muted}>Used by</span>
        <UsedBy variable={variable} list={list} />
        {canEdit ? (
          <Button
            size="sm"
            icon={Plus}
            onClick={() => {
              setSetting(true);
            }}
          >
            Set a value
          </Button>
        ) : null}
        {canEdit ? <RowActions variable={variable} list={list} onEdit={onEdit} /> : null}
      </div>
      {setting ? (
        <SetValueDialog
          variable={variable}
          onSaved={() => {
            setMore([]);
            void values.refetch();
          }}
          onClose={() => {
            setSetting(false);
          }}
        />
      ) : null}
      {values.isPending ? <Spinner label="Loading values" /> : null}
      {!values.isPending && rows.length === 0 ? (
        <EmptyState title="No values yet">
          Values appear when flows set them for viewers.
        </EmptyState>
      ) : null}
      {rows.length > 0 ? (
        <table className={flowStyles.table}>
          <thead>
            <tr>
              <th>Viewer</th>
              <th>Platform</th>
              <th>User id</th>
              <th>Value</th>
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
                    <ValueEditor
                      variable={variable}
                      value={row.value}
                      viewer={row}
                      label={`${row.displayName} value`}
                      onSaved={() => {
                        setMore([]);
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
        </table>
      ) : null}
      {rows.length >= PAGE && rows.length % PAGE === 0 ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            void loadMore();
          }}
        >
          Load more
        </Button>
      ) : null}
    </>
  );
}
