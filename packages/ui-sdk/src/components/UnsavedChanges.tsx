import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react';
import { ConfirmDialog } from './Dialog.tsx';

interface UnsavedChangesRegistry {
  readonly set: (id: symbol, dirty: boolean) => void;
  readonly remove: (id: symbol) => void;
  readonly anyDirty: () => boolean;
  readonly confirm: () => Promise<boolean>;
  /** After a confirmed `leave`: the navigation `go` starts doesn't ask a second time. */
  readonly passOnce: () => void;
}

const UnsavedChangesContext = createContext<UnsavedChangesRegistry | undefined>(undefined);

/**
 * Keeps track of unsaved changes below it and asks before they are discarded: a confirmation
 * dialog for `leave()` and the host's route blocker, the browser's own prompt on reload or close.
 * The panel wraps every page in one; plugin pages only call `useUnsavedChanges`.
 */
export function UnsavedChangesProvider({ children }: { readonly children: ReactNode }) {
  const entries = useRef(new Map<symbol, boolean>());
  const passing = useRef(false);
  const pending = useRef<
    { readonly promise: Promise<boolean>; readonly resolve: (ok: boolean) => void } | undefined
  >(undefined);
  const [asking, setAsking] = useState(false);
  const [registry] = useState<UnsavedChangesRegistry>(() => {
    const anyDirty = (): boolean => !passing.current && [...entries.current.values()].some(Boolean);
    return {
      set: (id, dirty) => {
        entries.current.set(id, dirty);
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
      confirm: () => {
        // Two blockers asking at once share one dialog.
        if (pending.current !== undefined) return pending.current.promise;
        let resolve: (ok: boolean) => void = () => undefined;
        const promise = new Promise<boolean>((done) => {
          resolve = done;
        });
        pending.current = { promise, resolve };
        setAsking(true);
        return promise;
      },
    };
  });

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

  const answer = (ok: boolean): void => {
    const current = pending.current;
    pending.current = undefined;
    setAsking(false);
    current?.resolve(ok);
  };

  return (
    <UnsavedChangesContext value={registry}>
      {children}
      <ConfirmDialog
        open={asking}
        title="Discard unsaved changes?"
        message="Your changes on this page will be lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={() => {
          answer(true);
        }}
        onCancel={() => {
          answer(false);
        }}
      />
    </UnsavedChangesContext>
  );
}

/**
 * Registers this component's unsaved changes while it is mounted. `leave(go)` runs `go` at once
 * when this component has none, otherwise after the user chose Discard. Without a provider
 * nothing is tracked and `leave` runs `go` at once.
 */
export function useUnsavedChanges(dirty: boolean): { readonly leave: (go: () => void) => void } {
  const registry = use(UnsavedChangesContext);
  const [id] = useState(() => Symbol('unsaved-changes'));

  useEffect(() => {
    registry?.set(id, dirty);
  }, [registry, id, dirty]);

  useEffect(
    () => () => {
      registry?.remove(id);
    },
    [registry, id],
  );

  return {
    leave: (go) => {
      if (registry === undefined || !dirty) {
        go();
        return;
      }
      void registry.confirm().then((ok) => {
        if (!ok) return;
        registry.passOnce();
        go();
      });
    },
  };
}

/** Host-only (`@petalbot/ui-sdk/host`): what the panel's route blocker asks. */
export function useLeaveConfirmation(): {
  readonly anyDirty: () => boolean;
  readonly confirm: () => Promise<boolean>;
} {
  const registry = use(UnsavedChangesContext);
  return registry ?? noRegistry;
}

const noRegistry = {
  anyDirty: (): boolean => false,
  confirm: (): Promise<boolean> => Promise.resolve(true),
};
