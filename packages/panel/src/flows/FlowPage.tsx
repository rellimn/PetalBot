import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  choiceRpcs,
  normalizeFlow,
  type Block,
  type Catalog,
  type Flow,
  type Problem,
} from '@petalbot/flows';
import { useChoiceLists } from '@petalbot/ui-sdk/host';
import {
  icons,
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Menu,
  SaveFooter,
  Spinner,
  Switch,
  useApi,
  usePermissionsLoaded,
  useToast,
  useUser,
  type MenuItem,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import {
  deleteFlow,
  flowsKeys,
  loadFlow,
  saveFlow,
  setFlowEnabled,
  setFlowModsMayUse,
  type FlowDetail,
  type FlowList,
} from './api.ts';
import { AddMenu, AddStepButton } from './AddMenu.tsx';
import { findBlock, insertBlock, laneKey, placeOf, removeBlock, type LaneRef } from './blocks.ts';
import { firstLine, nestedCount } from './lines.ts';
import { lineId, useOpenLine, type OpenLine } from './open-line.ts';
import { useDraft } from './draft.ts';
import { Canvas } from './Canvas.tsx';
import { FlowsPermissionNote, useFlowsData } from './FlowsPage.tsx';
import { InUseDialog } from './InUseDialog.tsx';
import { NumberErrorsProvider, useNumberErrorRegistry } from './numbers.ts';
import { useFlowsLive } from './live.ts';
import { useCanEditFlows } from './rights.ts';
import { TestRunDialog } from './TestRunDialog.tsx';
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
  const permissionsLoaded = usePermissionsLoaded();
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const lines = useOpenLine();
  const search = useSearch({ from: '/flows/$flowId' });
  const [mode, setMode] = useState<'view' | 'edit'>(search.edit === true ? 'edit' : 'view');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** The delete request in flight: a second confirm sends nothing. */
  const [removing, setRemoving] = useState(false);
  // Holds before the busy state renders (two clicks in one task).
  const removingNow = useRef(false);
  const choices = useChoiceLists(choiceRpcs(catalog));
  const context = contextOf(catalog, list, choices);
  const drafts = useDraft(detail.flow.id, detail, context, search.edit === true);
  const draft = drafts.draft;
  const editing = mode === 'edit' && draft !== undefined && canEdit;
  // The checker runs here too, so problems and default bindings follow the catalog.
  const { flow, problems } = normalizeFlow(editing ? draft.flow : detail.flow, context);
  const unsaved = editing && drafts.dirty;
  // The open line goes with its block (a remove, Discard) and with edit mode.
  const isTrigger = (target: string) => target === 'trigger' || target.startsWith('trigger:');
  const open =
    editing &&
    lines.open !== undefined &&
    (isTrigger(lines.open.target) || findBlock(flow.blocks, lines.open.target) !== undefined)
      ? lines.open
      : undefined;
  const storedErrors = errorsOf(normalizeFlow(detail.flow, context).problems).length > 0;
  const navigate = useNavigate();
  const owner = useUser().role === 'owner';
  const modsToggle = useModsToggle(detail);
  // Number boxes in the inspector report their errors; Save waits while any shows one.
  const [numberStates, reportNumberError] = useNumberErrorRegistry();
  const numberError = [...numberStates.values()].some((state) => state !== '');
  // A number box holding typed text the draft doesn't have yet (written when left) is a change.
  const changed = unsaved || (editing && numberStates.size > 0);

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

  const names = new Map(list.flows.map((row) => [row.id, row.name]));
  const usedBy = list.flows.find((row) => row.id === flow.id)?.usedBy ?? [];
  const callers = usedBy.map((id) => ({ id, name: names.get(id) ?? id }));

  const blocker = useBlocker({
    shouldBlockFn: () => changed,
    enableBeforeUnload: () => changed,
    withResolver: true,
  });

  const editorRef = useRef<HTMLDivElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  /** The line a click started editing from, and where it was on screen before edit mode. */
  const clickedLine = useRef<{ readonly element: HTMLElement; readonly top: number } | undefined>(
    undefined,
  );
  /** The line Escape closed: the focus goes back to it once it is a line again. */
  const focusLine = useRef<OpenLine | undefined>(undefined);
  useLayoutEffect(() => {
    const line = focusLine.current;
    focusLine.current = undefined;
    if (line === undefined) return;
    editorRef.current
      ?.querySelector<HTMLElement>(`[data-line="${lineId(line)}"]`)
      ?.focus({ preventScroll: true });
  }, [lines.open]);
  /** Where the focus goes once edit mode starts or ends (the buttons it was on unmount). */
  const focusAfter = useRef<'line' | 'selected' | 'edit' | undefined>(undefined);
  useLayoutEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = undefined;
    if (target === 'edit') editButton.current?.focus();
    if (target === 'selected') {
      editorRef.current?.querySelector<HTMLElement>('button[aria-pressed="true"]')?.focus();
    }
  }, [editing]);
  /** A line opened by a click, Enter or Add step: its control gets the focus, in view. */
  const focusOpen = useRef(false);
  // A frame later: text fields set up their editor in effects of their own (twice in dev).
  useEffect(() => {
    if (!focusOpen.current || open === undefined) return undefined;
    focusOpen.current = false;
    const clicked = clickedLine.current;
    clickedLine.current = undefined;
    const openFrame = () =>
      editorRef.current?.querySelector<HTMLElement>('[data-open-line]') ?? null;
    const line = openFrame();
    if (line !== null) {
      if (clicked !== undefined) keepInView(line, clicked.top);
      else line.scrollIntoView({ block: 'nearest' });
    }
    const frame = requestAnimationFrame(() => {
      const now = openFrame();
      if (now !== null) firstControl(now)?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [open]);

  /** Read-only again; a new flow's `?edit` goes too, so a reload doesn't reopen edit mode. */
  const toView = () => {
    focusAfter.current = 'edit';
    lines.close();
    setPickOnEdit(false);
    setMode('view');
    if (search.edit === true) {
      void navigate({
        to: '/flows/$flowId',
        params: { flowId: detail.flow.id },
        search: {},
        replace: true,
        ignoreBlocker: true,
      });
    }
  };

  const save = async (accepted: Accepted): Promise<void> => {
    if (draft === undefined || numberError) return;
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
      toView();
    } catch (error) {
      toast({ title: 'Saving the flow failed', description: errorText(error), tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const change = (next: Flow) => {
    drafts.change(next);
  };

  /** Back to read-only; an unchanged draft leaves nothing behind, a changed one is dropped. */
  const leave = () => {
    drafts.discard();
    toView();
  };

  /** Selecting another block closes the open line. */
  const select = (id: string | undefined) => {
    setSelected(id);
    if (lines.open !== undefined && lines.open.target !== id) lines.close();
  };

  /**
   * A click on a line opens it in place and selects its block. In read-only it starts editing
   * first (the stored draft if there is one); when that draft no longer has the block, nothing
   * opens and nothing is selected.
   */
  const lineClicked = (target: string, key: string) => {
    let blocks = editing ? draft.flow.blocks : detail.flow.blocks;
    if (!editing) {
      if (draft === undefined) drafts.start();
      else blocks = draft.flow.blocks;
      focusAfter.current = 'line';
      setMode('edit');
    }
    if (isTrigger(target) || findBlock(blocks, target)) {
      setSelected(target);
      focusOpen.current = true;
      lines.openLine({ target, key });
    } else {
      setSelected(undefined);
      lines.close();
    }
  };

  /** Add step in an empty read-only flow: edit mode opens with the step picker. */
  const [pickOnEdit, setPickOnEdit] = useState(false);
  /** A block that holds steps waits for the confirm before it goes. */
  const [removeAsk, setRemoveAsk] = useState<Block | undefined>(undefined);
  /** Where the focus goes after a remove: a block's name or a lane's Add step (`data-*`). */
  const focusAfterRemove = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const target = focusAfterRemove.current;
    focusAfterRemove.current = undefined;
    if (target !== undefined) editorRef.current?.querySelector<HTMLElement>(target)?.focus();
  });
  const removeNow = (block: Block) => {
    const place = placeOf(flow.blocks, block.id);
    if (place !== undefined) {
      const next = place.lane[place.index + 1] ?? place.lane[place.index - 1];
      focusAfterRemove.current =
        next === undefined
          ? `[data-lane="${laneKey(place.at)}"]`
          : `[data-line="${lineId({ target: next.id, key: 'name' })}"]`;
    }
    setSelected(undefined);
    lines.close();
    change({ ...flow, blocks: removeBlock(flow.blocks, block.id) });
  };
  const askRemove = (block: Block) => {
    if (nestedCount(block) === 0) removeNow(block);
    else setRemoveAsk(block);
  };

  const closeLine = (by: 'escape' | 'outside') => {
    if (by === 'escape') focusLine.current = lines.open;
    lines.close();
  };

  const manual = detail.flow.triggers.some((t) => t.type === 'manual');
  // Rare actions: in the "..." menu left of the main ones.
  const menuItems: MenuItem[] = [
    ...(owner && flow.kind === 'flow' && manual
      ? [
          {
            label: detail.modsMayUse
              ? 'Stop mods running it from widgets'
              : 'Let mods run it from widgets',
            disabled: modsToggle.isPending,
            onSelect: () => {
              modsToggle.mutate(!detail.modsMayUse);
            },
          },
        ]
      : []),
    ...(canEdit
      ? [
          {
            label: 'Delete flow...',
            tone: 'danger' as const,
            onSelect: () => {
              setDeleting(true);
            },
          },
        ]
      : []),
  ];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerMain}>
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
          {/* The flow's state sits with its name; actions go right. */}
          {!editing && flow.kind === 'flow' ? (
            canEdit ? (
              <EnabledSwitch detail={detail} />
            ) : (
              <span className={styles.muted}>{detail.enabled ? 'On' : 'Off'}</span>
            )
          ) : null}
          {!editing && flow.kind === 'subflow' ? (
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
          ) : null}
          {!editing ? (
            <Link to="/flows/$flowId/runs" params={{ flowId: flow.id }}>
              Runs
            </Link>
          ) : null}
        </div>
        <div className={styles.headerActions}>
          {menuItems.length > 0 ? <Menu label="More flow actions" items={menuItems} /> : null}
          {canEdit ? (
            <Button
              icon={icons.Play}
              title="Start it now with values you choose"
              disabled={editing ? errorsOf(problems).length > 0 : storedErrors}
              onClick={() => {
                setTesting(true);
              }}
            >
              Run
            </Button>
          ) : null}
          {canEdit && !editing ? (
            <Button
              ref={editButton}
              variant="primary"
              icon={icons.Edit}
              onClick={() => {
                if (draft === undefined) drafts.start();
                focusAfter.current = 'selected';
                setMode('edit');
              }}
            >
              Edit
            </Button>
          ) : null}
        </div>
      </header>
      {canEdit || !permissionsLoaded ? null : <FlowsPermissionNote />}
      {detail.attention === null ? null : (
        <Banner tone="warning">Needs attention: {detail.attention}</Banner>
      )}
      {!editing && canEdit && draft !== undefined && drafts.dirty ? (
        <Banner
          action={
            <span className={styles.inline}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  drafts.discard();
                }}
              >
                Discard draft
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setMode('edit');
                }}
              >
                Continue editing
              </Button>
            </span>
          }
        >
          You have a draft of this flow.
        </Banner>
      ) : null}
      <div
        ref={editorRef}
        className={styles.editor}
        // Notes which line a click starts editing from, before edit mode moves it.
        onClickCapture={(event) => {
          const line =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>('[data-clickable]')
              : null;
          clickedLine.current =
            line === null ? undefined : { element: line, top: line.getBoundingClientRect().top };
        }}
      >
        <NumberErrorsProvider value={reportNumberError}>
          <Canvas
            flow={flow}
            context={context}
            problems={problems}
            selected={selected}
            onSelect={select}
            {...(canEdit ? { onLine: lineClicked } : {})}
            {...(editing
              ? {
                  open,
                  onClose: closeLine,
                  onChange: change,
                  onRemove: askRemove,
                  editing: {
                    addSlot: (at: LaneRef) => (
                      <AddMenu
                        at={at}
                        defaultOpen={at.lane === 'root' && pickOnEdit}
                        flow={flow}
                        context={context}
                        onAdd={(block) => {
                          const next = { ...flow, blocks: insertBlock(flow.blocks, at, block) };
                          change(next);
                          setSelected(block.id);
                          // As the canvas shows it: with the default bindings filled in.
                          const shown = normalizeFlow(next, context).flow;
                          const added = findBlock(shown.blocks, block.id) ?? block;
                          const key = firstLine(added, shown, context);
                          if (key === undefined) {
                            lines.close();
                          } else {
                            focusOpen.current = true;
                            lines.openLine({ target: block.id, key });
                          }
                        }}
                      />
                    ),
                  },
                }
              : canEdit && flow.blocks.length === 0
                ? {
                    // An empty flow: Add step starts editing with the step picker open.
                    emptyAdd: (
                      <div className={styles.addSlot}>
                        <AddStepButton
                          lane="the flow"
                          onClick={() => {
                            if (draft === undefined) drafts.start();
                            setPickOnEdit(true);
                            setMode('edit');
                          }}
                        />
                      </div>
                    ),
                  }
                : {})}
          />
        </NumberErrorsProvider>
      </div>
      {editing ? (
        <SaveFooter
          guardLeave={false}
          save={{
            dirty: changed,
            saving,
            ...(numberError ? { blocked: 'Fix the number first' } : {}),
            onSave: async () => {
              await save({});
              return false;
            },
            onDiscard: leave,
            onDone: leave,
          }}
        />
      ) : null}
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
        open={removeAsk !== undefined}
        title={
          removeAsk === undefined
            ? ''
            : `Remove ${removeAsk.name} and its ${String(nestedCount(removeAsk))} ${
                nestedCount(removeAsk) === 1 ? 'step' : 'steps'
              }?`
        }
        message="The steps inside it are removed too."
        confirmLabel="Remove"
        tone="danger"
        onConfirm={() => {
          if (removeAsk !== undefined) removeNow(removeAsk);
          setRemoveAsk(undefined);
        }}
        onCancel={() => {
          setRemoveAsk(undefined);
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
function useModsToggle(detail: FlowDetail) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (modsMayUse: boolean) => setFlowModsMayUse(api, detail.flow.id, modsMayUse),
    onSuccess: ({ modsMayUse }) => {
      queryClient.setQueryData<FlowDetail>(flowsKeys.flow(detail.flow.id), (current) =>
        current === undefined ? current : { ...current, modsMayUse },
      );
      toast({
        title: modsMayUse ? 'Mods can run it from widgets' : 'Only you can run it from widgets',
        tone: 'success',
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: flowsKeys.list }),
    onError: (error) => {
      toast({
        title: 'Changing the setting failed',
        description: errorText(error),
        tone: 'danger',
      });
    },
  });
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

/** The nearest ancestor of `element` that scrolls vertically, else the page. */
function scrollerOf(element: Element): Element | null {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      parent.scrollHeight > parent.clientHeight
    )
      return parent;
  }
  return document.scrollingElement;
}

/**
 * After a line click opened it (and maybe started edit mode, which adds Add step rows above it):
 * scrolls so the open line stays where the line was, and clear of the footer.
 */
function keepInView(line: HTMLElement, top: number): void {
  scrollerOf(line)?.scrollBy({ top: line.getBoundingClientRect().top - top });
  line.scrollIntoView({ block: 'nearest' });
}

const FOCUSABLE =
  '[contenteditable="true"], input:not([type="radio"]), select, textarea, button, [tabindex="0"]';

/** The first control of an open line that isn't in its head (the (i), Fixed | Value). */
function firstControl(frame: HTMLElement): HTMLElement | undefined {
  const all = [...frame.querySelectorAll<HTMLElement>(FOCUSABLE)];
  return all.find((element) => element.closest('[data-field-head]') === null) ?? all[0];
}
