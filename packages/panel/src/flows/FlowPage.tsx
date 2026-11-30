import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { FlaskConical, Pencil, Play, Save, Trash2 } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { choiceRpcs, normalizeFlow, type Catalog, type Flow, type Problem } from '@petalbot/flows';
import { useChoiceLists } from '@petalbot/ui-sdk/host';
import {
  Status,
  Banner,
  Button,
  ConfirmButton,
  ConfirmDialog,
  EmptyState,
  Input,
  Spinner,
  Switch,
  useApi,
  useToast,
  useUser,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import {
  deleteFlow,
  flowsKeys,
  loadFlow,
  runFlow,
  saveFlow,
  setFlowEnabled,
  setFlowModsMayUse,
  type FlowDetail,
  type FlowList,
} from './api.ts';
import { AddMenu } from './AddMenu.tsx';
import { insertBlock, type LaneRef } from './blocks.ts';
import { useDraft } from './draft.ts';
import { Canvas } from './Canvas.tsx';
import { useFlowsData } from './FlowsPage.tsx';
import { InUseDialog } from './InUseDialog.tsx';
import { Inspector } from './Inspector.tsx';
import { NumberErrorsProvider, useNumberErrorRegistry } from './numbers.ts';
import { useFlowsLive } from './live.ts';
import { useCanEditFlows } from './rights.ts';
import { refusal, RunWarning, TestRunDialog } from './TestRunDialog.tsx';
import { contextOf } from './values.ts';
import styles from './flows.module.css';

const errorsOf = (problems: readonly Problem[]) => problems.filter((p) => p.severity === 'error');

export function FlowPage() {
  useFlowsLive();
  const api = useApi();
  const { flowId } = useParams({ from: '/flows/$flowId' });
  const { catalog, list } = useFlowsData();
  const detail = useQuery({
    queryKey: flowsKeys.flow(flowId),
    queryFn: () => loadFlow(api, flowId),
  });
  if (detail.isPending || catalog.isPending || list.isPending) {
    return <Spinner label="Loading the flow" />;
  }
  if (detail.isError || catalog.isError || list.isError) {
    return (
      <EmptyState title="The flow could not be loaded">
        {errorText(detail.error ?? catalog.error ?? list.error)}
      </EmptyState>
    );
  }
  return <FlowView key={flowId} detail={detail.data} catalog={catalog.data} list={list.data} />;
}

function FlowView({
  detail,
  catalog,
  list,
}: {
  readonly detail: FlowDetail;
  readonly catalog: Catalog;
  readonly list: FlowList;
}) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canEdit = useCanEditFlows();
  const [selected, setSelected] = useState('trigger');
  const search = useSearch({ from: '/flows/$flowId' });
  const [mode, setMode] = useState<'view' | 'edit'>(search.edit === true ? 'edit' : 'view');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [running, setRunning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** The delete and run requests in flight: a second confirm sends nothing. */
  const [removing, setRemoving] = useState(false);
  const [starting, setStarting] = useState(false);
  // Guards that hold before the busy state renders (two clicks in one task).
  const removingNow = useRef(false);
  const startingNow = useRef(false);
  const choices = useChoiceLists(choiceRpcs(catalog));
  const context = contextOf(catalog, list, choices);
  const drafts = useDraft(detail.flow.id, detail, context);
  const draft = drafts.draft;
  const editing = mode === 'edit' && draft !== undefined && canEdit;
  // The checker runs here too, so problems and default bindings follow the catalog.
  const { flow, problems } = normalizeFlow(editing ? draft.flow : detail.flow, context);
  const unsaved = editing && drafts.dirty;
  const storedErrors = errorsOf(normalizeFlow(detail.flow, context).problems).length > 0;
  const navigate = useNavigate();
  // Number boxes in the inspector report their errors; Save waits while any shows one.
  const [numberErrors, reportNumberError] = useNumberErrorRegistry();

  const remove = async () => {
    if (removingNow.current) return;
    removingNow.current = true;
    setRemoving(true);
    try {
      await deleteFlow(api, detail.flow.id);
      drafts.discard();
      setMode('view');
      void navigate({ to: '/flows', ignoreBlocker: true });
      // The flow is gone: drop its query instead of refetching it (a 404).
      queryClient.removeQueries({ queryKey: flowsKeys.flow(detail.flow.id) });
      void queryClient.invalidateQueries({ queryKey: flowsKeys.list });
    } catch (error) {
      toast({
        title: `${detail.flow.name} was not deleted`,
        description: errorText(error),
        tone: 'danger',
      });
    } finally {
      removingNow.current = false;
      setRemoving(false);
      setDeleting(false);
    }
  };

  const runNow = async () => {
    if (startingNow.current) return;
    startingNow.current = true;
    setStarting(true);
    try {
      const { runId } = await runFlow(api, detail.flow.id);
      setRunning(false);
      void navigate({
        to: '/flows/$flowId/runs/$runId',
        params: { flowId: detail.flow.id, runId },
      });
    } catch (error) {
      toast({ title: 'The run was refused', description: refusal(error), tone: 'danger' });
    } finally {
      startingNow.current = false;
      setStarting(false);
    }
  };
  const names = new Map(list.flows.map((row) => [row.id, row.name]));
  const usedBy = list.flows.find((row) => row.id === flow.id)?.usedBy ?? [];
  const callers = usedBy.map((id) => ({ id, name: names.get(id) ?? id }));

  const blocker = useBlocker({
    shouldBlockFn: () => unsaved,
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  });

  const save = async (accepted: Accepted): Promise<void> => {
    if (draft === undefined || numberErrors.size > 0) return;
    setSaving(true);
    try {
      const latest = await loadFlow(api, flow.id);
      if (!accepted.conflict && latest.updatedAt !== draft.base) {
        setConfirm({ kind: 'conflict', accepted });
        return;
      }
      if (!accepted.errors && latest.enabled && errorsOf(problems).length > 0) {
        setConfirm({ kind: 'errors', accepted });
        return;
      }
      const saved = await saveFlow(api, draft.flow);
      queryClient.setQueryData<FlowDetail>(flowsKeys.flow(flow.id), {
        ...latest,
        flow: saved.flow,
        problems: saved.problems,
        updatedAt: saved.updatedAt,
        enabled: latest.enabled && errorsOf(saved.problems).length === 0,
      });
      void queryClient.invalidateQueries({ queryKey: flowsKeys.list });
      drafts.discard();
      setMode('view');
    } catch (error) {
      toast({ title: 'Saving the flow failed', description: errorText(error), tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const change = (next: Flow) => {
    drafts.change(next);
  };

  let actions: ReactNode;
  if (editing) {
    actions = (
      <>
        <Button
          variant="ghost"
          icon={Trash2}
          onClick={() => {
            setDeleting(true);
          }}
        >
          Delete flow
        </Button>
        {unsaved ? <Status tone="warning">Not saved</Status> : null}
        {unsaved ? (
          <ConfirmButton
            variant="ghost"
            confirmLabel="Discard changes"
            onConfirm={() => {
              drafts.discard();
              setMode('view');
            }}
          >
            Discard
          </ConfirmButton>
        ) : (
          <Button
            variant="ghost"
            onClick={() => {
              drafts.discard();
              setMode('view');
            }}
          >
            Discard
          </Button>
        )}
        {numberErrors.size > 0 ? <span className={styles.muted}>Fix the number first</span> : null}
        <Button
          variant="primary"
          icon={Save}
          loading={saving}
          disabled={numberErrors.size > 0}
          onClick={() => {
            void save({});
          }}
        >
          Save
        </Button>
      </>
    );
  } else if (flow.kind === 'subflow') {
    actions = (
      <span className={styles.usedBy}>
        <span className={styles.muted}>Used by</span>
        {usedBy.length === 0 ? (
          <span className={styles.muted}>no flow</span>
        ) : (
          usedBy.map((id) => (
            <Link key={id} to="/flows/$flowId" params={{ flowId: id }}>
              {names.get(id) ?? id}
            </Link>
          ))
        )}
      </span>
    );
  } else {
    actions = canEdit ? (
      <EnabledSwitch detail={detail} />
    ) : (
      <span className={styles.muted}>{detail.enabled ? 'On' : 'Off'}</span>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/flows" className={styles.back}>
          Flows &gt;
        </Link>
        {editing ? (
          <Input
            aria-label="Flow name"
            className={styles.nameInput}
            value={flow.name}
            maxLength={80}
            onChange={(event) => {
              change({ ...flow, name: event.target.value });
            }}
          />
        ) : (
          <h1>{flow.name}</h1>
        )}
        {actions}
        {!editing && detail.flow.triggers.some((t) => t.type === 'manual') ? (
          <ModsSwitch detail={detail} />
        ) : null}
        {!editing ? (
          <Link to="/flows/$flowId/runs" params={{ flowId: flow.id }} className={styles.open}>
            Runs
          </Link>
        ) : null}
        {canEdit &&
        flow.kind === 'flow' &&
        detail.flow.triggers.some((t) => t.type === 'manual') ? (
          <Button
            icon={Play}
            title="Start the flow now, as if it was triggered"
            disabled={storedErrors}
            onClick={() => {
              setRunning(true);
            }}
          >
            Run
          </Button>
        ) : null}
        {canEdit ? (
          <Button
            variant={editing ? 'secondary' : 'primary'}
            icon={FlaskConical}
            title="Start it with values you choose; marked Test"
            disabled={editing ? errorsOf(problems).length > 0 : storedErrors}
            onClick={() => {
              setTesting(true);
            }}
          >
            Test run
          </Button>
        ) : null}
        {canEdit && !editing ? (
          <Button
            icon={Pencil}
            onClick={() => {
              if (draft === undefined) drafts.start();
              setMode('edit');
            }}
          >
            Edit
          </Button>
        ) : null}
      </header>
      {detail.attention === null ? null : (
        <Banner tone="warning">Needs attention: {detail.attention}</Banner>
      )}
      {!editing && canEdit && draft !== undefined ? (
        <Banner
          action={
            <span className={styles.inline}>
              <Button
                size="sm"
                onClick={() => {
                  setMode('edit');
                }}
              >
                Continue editing
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  drafts.discard();
                }}
              >
                Discard draft
              </Button>
            </span>
          }
        >
          You have a draft of this flow.
        </Banner>
      ) : null}
      <div className={styles.editor}>
        <Canvas
          flow={flow}
          context={context}
          problems={problems}
          selected={selected}
          onSelect={setSelected}
          {...(editing
            ? {
                editing: {
                  addSlot: (at: LaneRef) => (
                    <AddMenu
                      at={at}
                      flow={flow}
                      context={context}
                      onAdd={(block) => {
                        change({ ...flow, blocks: insertBlock(flow.blocks, at, block) });
                        setSelected(block.id);
                      }}
                    />
                  ),
                },
              }
            : {})}
        />
        <aside className={styles.side} aria-label="Selected step">
          <NumberErrorsProvider value={reportNumberError}>
            <Inspector
              key={selected}
              flow={flow}
              context={context}
              problems={problems}
              selected={selected}
              onSelect={setSelected}
              {...(editing ? { onChange: change } : {})}
            />
          </NumberErrorsProvider>
        </aside>
      </div>
      {testing ? (
        <TestRunDialog
          flow={editing ? flow : detail.flow}
          draft={editing}
          catalog={catalog}
          variables={list.variables}
          onClose={() => {
            setTesting(false);
          }}
        />
      ) : null}
      {deleting && callers.length > 0 ? (
        <InUseDialog
          name={detail.flow.name}
          users={callers}
          onClose={() => {
            setDeleting(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting && callers.length === 0}
        title={`Delete ${detail.flow.name}?`}
        message="The flow, its draft and its runs are deleted."
        confirmLabel="Delete"
        tone="danger"
        busy={removing}
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => {
          setDeleting(false);
        }}
      />
      <ConfirmDialog
        open={running}
        title="Run the flow?"
        message={<RunWarning />}
        confirmLabel="Run for real"
        busy={starting}
        onConfirm={() => {
          void runNow();
        }}
        onCancel={() => {
          setRunning(false);
        }}
      />
      <ConfirmDialog
        open={confirm?.kind === 'conflict'}
        title="Overwrite the newer version?"
        message="Someone saved this flow after you started editing. Saving replaces their version with yours."
        confirmLabel="Overwrite"
        tone="danger"
        onConfirm={() => {
          const accepted = confirm?.accepted ?? {};
          setConfirm(null);
          void save({ ...accepted, conflict: true });
        }}
        onCancel={() => {
          setConfirm(null);
        }}
      />
      <ConfirmDialog
        open={confirm?.kind === 'errors'}
        title="Save with problems?"
        message="Saving switches the flow off until its problems are fixed."
        confirmLabel="Save anyway"
        onConfirm={() => {
          const accepted = confirm?.accepted ?? {};
          setConfirm(null);
          void save({ ...accepted, errors: true });
        }}
        onCancel={() => {
          setConfirm(null);
        }}
      />
      <ConfirmDialog
        open={blocker.status === 'blocked'}
        title="Leave without saving?"
        message="Your draft stays and can be continued."
        confirmLabel="Leave"
        onConfirm={() => {
          blocker.proceed?.();
        }}
        onCancel={() => {
          blocker.reset?.();
        }}
      />
    </div>
  );
}

interface Accepted {
  readonly conflict?: boolean;
  readonly errors?: boolean;
}

interface Confirm {
  readonly kind: 'conflict' | 'errors';
  readonly accepted: Accepted;
}

/** Owner only: lets mods run this flow from Run flow widgets. */
function ModsSwitch({ detail }: { readonly detail: FlowDetail }) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const owner = useUser().role === 'owner';
  const toggle = useMutation({
    mutationFn: (modsMayUse: boolean) => setFlowModsMayUse(api, detail.flow.id, modsMayUse),
    onSuccess: ({ modsMayUse }) => {
      queryClient.setQueryData<FlowDetail>(flowsKeys.flow(detail.flow.id), (current) =>
        current === undefined ? current : { ...current, modsMayUse },
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: flowsKeys.list }),
    onError: (error) => {
      toast({ title: 'Changing the switch failed', description: errorText(error), tone: 'danger' });
    },
  });
  return (
    <span className={styles.setting} title={owner ? undefined : 'Only the owner changes this'}>
      <Switch
        label="Mods may use this from widgets"
        checked={toggle.isPending ? toggle.variables : detail.modsMayUse}
        disabled={!owner || toggle.isPending}
        onCheckedChange={(next) => {
          toggle.mutate(next);
        }}
      />
      <span aria-hidden>Mods may use this from widgets</span>
    </span>
  );
}

function EnabledSwitch({ detail }: { readonly detail: FlowDetail }) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const broken = errorsOf(detail.problems).length > 0;
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setFlowEnabled(api, detail.flow.id, enabled),
    onSuccess: (next) => {
      queryClient.setQueryData(flowsKeys.flow(detail.flow.id), next);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: flowsKeys.list }),
    onError: (error) => {
      toast({ title: 'Switching the flow failed', description: errorText(error), tone: 'danger' });
    },
  });
  return (
    <span
      className={styles.setting}
      title={broken && !detail.enabled ? 'Fix the problems first' : undefined}
    >
      <Switch
        label="Flow on"
        checked={toggle.isPending ? toggle.variables : detail.enabled}
        disabled={(broken && !detail.enabled) || toggle.isPending}
        onCheckedChange={(next) => {
          toggle.mutate(next);
        }}
      />
      <span aria-hidden>{detail.enabled ? 'On' : 'Off'}</span>
    </span>
  );
}
