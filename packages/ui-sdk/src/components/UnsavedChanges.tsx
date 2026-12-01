import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';

/** How a guarded switch went: nothing to save, saved first, or changes dropped. */
export type LeaveOutcome = 'clean' | 'saved' | 'discarded';

interface Entry {
  readonly dirty: boolean;
  /** Saves this part's changes; true when they are stored. Absent: it can't save (blocked). */
  readonly save: (() => Promise<boolean>) | undefined;
}

interface UnsavedChangesRegistry {
  readonly set: (id: symbol, entry: Entry) => void;
  readonly remove: (id: symbol) => void;
  readonly anyDirty: () => boolean;
  /** Asks; resolves with how it went, or undefined when the person stays. */
  readonly ask: () => Promise<Exclude<LeaveOutcome, 'clean'> | undefined>;
  /** After a confirmed `leave`: the navigation `go` starts doesn't ask a second time. */
  readonly passOnce: () => void;
}

/** What a click can start a navigation from (a link, a tab, a button). */
const ACTIVATABLE = 'a[href], button, [role="tab"], [tabindex]';

const UnsavedChangesContext = createContext<UnsavedChangesRegistry | undefined>(undefined);

type Answer = Exclude<LeaveOutcome, 'clean'> | undefined;

/**
 * Keeps track of unsaved changes below it and asks before they are discarded: a dialog for
 * `leave()` and the host's route blocker (Save, Discard or Keep editing; Save only while every
 * dirty part can save), the browser's own prompt on reload or close. The panel wraps every page
 * in one; plugin pages only call `useUnsavedChanges` (a `Surface` with `save` does it for them).
 */
export function UnsavedChangesProvider({ children }: { readonly children: ReactNode }) {
  const entries = useRef(new Map<symbol, Entry>());
  const passing = useRef(false);
  const pending = useRef<
    { readonly promise: Promise<Answer>; readonly resolve: (answer: Answer) => void } | undefined
  >(undefined);
  // While asking: whether Save is offered.
  const [asking, setAsking] = useState<{ readonly canSave: boolean } | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  // The element the last pointer press landed on (a tab switches on press, before it has the
  // focus); cleared by keys, since then the focus is where the person is.
  const pressed = useRef<HTMLElement | undefined>(undefined);
  // What started the question; Keep editing puts the focus back there.
  const origin = useRef<HTMLElement | undefined>(undefined);
  const stayed = useRef(false);
  const dirtyEntries = (): Entry[] => [...entries.current.values()].filter((entry) => entry.dirty);
  const [registry] = useState<UnsavedChangesRegistry>(() => {
    const anyDirty = (): boolean => !passing.current && dirtyEntries().length > 0;
    return {
      set: (id, entry) => {
        entries.current.set(id, entry);
      },
      remove: (id) => {
        entries.current.delete(id);
      },
      anyDirty,
      passOnce: () => {
        passing.current = true;
        // Long enough for a navigation started by `go` to pass the route blocker.
        setTimeout(() => {
          passing.current = false;
        }, 0);
      },
      ask: () => {
        // Two blockers asking at once share one dialog.
        if (pending.current !== undefined) return pending.current.promise;
        let resolve: (answer: Answer) => void = () => undefined;
        const promise = new Promise<Answer>((done) => {
          resolve = done;
        });
        pending.current = { promise, resolve };
        const active = document.activeElement;
        origin.current =
          pressed.current?.isConnected === true
            ? pressed.current
            : active instanceof HTMLElement && active !== document.body
              ? active
              : undefined;
        setAsking({ canSave: dirtyEntries().every((entry) => entry.save !== undefined) });
        return promise;
      },
    };
  });

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target.closest(ACTIVATABLE) : null;
      pressed.current = target instanceof HTMLElement ? target : undefined;
    };
    const onKeyDown = (): void => {
      pressed.current = undefined;
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (!registry.anyDirty()) return;
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [registry]);

  const answer = (value: Answer): void => {
    const current = pending.current;
    pending.current = undefined;
    stayed.current = value === undefined;
    setAsking(undefined);
    current?.resolve(value);
  };
  const saveAll = async (): Promise<void> => {
    setSaving(true);
    let saved = true;
    try {
      for (const entry of dirtyEntries()) {
        // A failed save shows its own error (a field, a toast); the person stays.
        if (entry.save === undefined || !(await entry.save().catch(() => false))) {
          saved = false;
          break;
        }
      }
    } finally {
      setSaving(false);
    }
    answer(saved ? 'saved' : undefined);
  };

  const canSave = asking?.canSave === true;
  return (
    <UnsavedChangesContext value={registry}>
      {children}
      <Dialog
        open={asking !== undefined}
        onOpenChange={(open) => {
          if (!open && !saving) answer(undefined);
        }}
        onCloseAutoFocus={(event) => {
          const element = origin.current;
          origin.current = undefined;
          // Keep editing: back to the link or tab that started it (a pressed tab never had the
          // focus, so the dialog would return it to the page).
          if (stayed.current && element?.isConnected === true) {
            event.preventDefault();
            returnFocus(element);
          }
        }}
        title={canSave ? 'Save your changes?' : 'Discard unsaved changes?'}
        description={
          canSave
            ? 'You have unsaved changes on this page.'
            : 'Your changes on this page will be lost.'
        }
        footer={
          <>
            <Button
              variant="ghost"
              disabled={saving}
              onClick={() => {
                answer(undefined);
              }}
            >
              Keep editing
            </Button>
            <Button
              variant={canSave ? 'secondary' : 'danger'}
              disabled={saving}
              onClick={() => {
                answer('discarded');
              }}
            >
              Discard
            </Button>
            {canSave ? (
              <Button
                variant="primary"
                loading={saving}
                onClick={() => {
                  void saveAll();
                }}
              >
                Save
              </Button>
            ) : null}
          </>
        }
      />
    </UnsavedChangesContext>
  );
}

/**
 * Focuses `element`; for a tab that wasn't selected, the selected tab of its list instead (tabs
 * select on focus, so focusing it would ask again).
 */
function returnFocus(element: HTMLElement): void {
  if (element.getAttribute('role') === 'tab' && element.getAttribute('aria-selected') !== 'true') {
    const selected = element
      .closest('[role="tablist"]')
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (selected) {
      selected.focus();
      return;
    }
  }
  element.focus();
}

/**
 * Registers this component's unsaved changes while it is mounted. `save` (optional) lets the
 * leave dialog offer Save: it saves and resolves true once stored (leave it out while saving
 * isn't possible, e.g. a field is invalid). `leave(go)` runs `go` at once when this component has
 * none, otherwise after the person chose Save or Discard. Without a provider nothing is tracked
 * and `leave` runs `go` at once.
 */
export function useUnsavedChanges(
  dirty: boolean,
  save?: () => Promise<boolean>,
): { readonly leave: (go: (outcome: LeaveOutcome) => void) => void } {
  const registry = use(UnsavedChangesContext);
  const [id] = useState(() => Symbol('unsaved-changes'));

  useEffect(() => {
    registry?.set(id, { dirty, save });
  }, [registry, id, dirty, save]);

  useEffect(
    () => () => {
      registry?.remove(id);
    },
    [registry, id],
  );

  return {
    leave: (go) => {
      guarded(registry, dirty, go);
    },
  };
}

/**
 * For in-page switches of a page holding editors (a list next to an editor): `leave(go)` asks
 * when anything on the page has unsaved changes and tells `go` how it went (e.g. remount the
 * editor after "discarded"). It registers nothing itself.
 */
export function useLeave(): { readonly leave: (go: (outcome: LeaveOutcome) => void) => void } {
  const registry = use(UnsavedChangesContext);
  return {
    leave: (go) => {
      guarded(registry, registry?.anyDirty() === true, go);
    },
  };
}

function guarded(
  registry: UnsavedChangesRegistry | undefined,
  dirty: boolean,
  go: (outcome: LeaveOutcome) => void,
): void {
  if (registry === undefined || !dirty) {
    go('clean');
    return;
  }
  void registry.ask().then((outcome) => {
    if (outcome === undefined) return;
    registry.passOnce();
    go(outcome);
  });
}

/** Host-only (`@petalbot/ui-sdk/host`): what the panel's route blocker asks. */
export function useLeaveConfirmation(): {
  readonly anyDirty: () => boolean;
  readonly confirm: () => Promise<boolean>;
} {
  const registry = use(UnsavedChangesContext);
  if (registry === undefined) return noRegistry;
  return {
    anyDirty: registry.anyDirty,
    // True once the changes were saved or discarded.
    confirm: async () => (await registry.ask()) !== undefined,
  };
}

const noRegistry = {
  anyDirty: (): boolean => false,
  confirm: (): Promise<boolean> => Promise.resolve(true),
};
