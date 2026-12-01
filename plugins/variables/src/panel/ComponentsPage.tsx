/**
 * The "Components" page: a table of the built-in and own components with the overlays that use
 * them. A row opens the editor in place of the table. New, Duplicate and Make a copy open an
 * unsaved draft (stored by its first Save); import stores at once.
 */
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  Banner,
  Button,
  ConfirmDialog,
  LoadFailed,
  Menu,
  PageActions,
  Spinner,
  toast,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import { sanitizeMarkup, type SavedComponent } from '../component/index.ts';
import styles from '../panel.module.css';
import { ComponentEditor, type EditorTarget } from './ComponentEditor.tsx';
import { ComponentList, type ComponentInfo } from './ComponentList.tsx';
import { exportFile, parseExportFile } from './exchange.ts';
import { NameDialog } from './NameDialog.tsx';
import { NAME_TAKEN, NewComponentDialog, nameTaken } from './NewComponentDialog.tsx';

const NEW_COMPONENT: Omit<SavedComponent, 'name'> = {
  markup: '<span class="value">{value}</span>',
  css: '',
  slots: [{ id: 'value', name: 'value', type: 'number', sample: '12' }],
  modes: [{ name: 'normal', when: [] }],
  defaultMode: 'normal',
};

const savedOf = ({
  name,
  markup,
  css,
  slots,
  modes,
  defaultMode,
}: SavedComponent): SavedComponent => ({ name, markup, css, slots, modes, defaultMode });

function download(component: SavedComponent) {
  const file = exportFile(component);
  const url = URL.createObjectURL(new Blob([file.text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
}

/** "<name> copy", or the next free "<name> copy 2", "<name> copy 3", ... */
export function copyName(names: readonly string[], name: string): string {
  const base = `${name} copy`.slice(0, 40);
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? base : `${base} ${String(n)}`;
    if (!nameTaken(names, candidate)) return candidate;
  }
}

interface Editing {
  /** Stays the same when a draft is stored, so the editor keeps its state. */
  readonly key: number;
  readonly target: EditorTarget;
  /** The draft's start, or the saved version until the list has it. */
  readonly component: SavedComponent;
}

type Renaming =
  { readonly kind: 'saved'; readonly component: ComponentInfo } | { readonly kind: 'draft' };

export function ComponentsPage() {
  const list = api.variables.components.useQuery();
  const [editing, setEditing] = useState<Editing | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Renaming | undefined>(undefined);
  const [deleting, setDeleting] = useState<ComponentInfo | undefined>(undefined);
  const [importError, setImportError] = useState<string | undefined>(undefined);
  const [importNote, setImportNote] = useState<string | undefined>(undefined);
  const nextKey = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const remove = api.variables.deleteComponent.useMutation({
    error: 'Could not delete the component',
  });

  if (list.data === undefined) {
    return list.isError ? (
      <LoadFailed
        what="components"
        onRetry={() => {
          void list.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading components" />
    );
  }
  const components = list.data;
  const names = components.map((component) => component.name);

  const open = (target: EditorTarget, component: SavedComponent) => {
    nextKey.current += 1;
    setEditing({ key: nextKey.current, target, component });
  };
  const openSaved = (component: ComponentInfo) => {
    open({ kind: 'saved', ref: component.ref }, savedOf(component));
  };
  const openCopy = (component: SavedComponent) => {
    open({ kind: 'draft' }, { ...savedOf(component), name: copyName(names, component.name) });
  };

  const importFile = async (file: File) => {
    const parsed = parseExportFile(await file.text());
    if (!parsed.ok) {
      setImportError(parsed.error);
      return;
    }
    setImportError(undefined);
    setImportNote(undefined);
    try {
      const result = await api.variables.importComponent.call(parsed.component);
      if (result.ok) {
        // The file may hold markup the overlay never shows: say what goes.
        const { removed } = sanitizeMarkup(parsed.component.markup, window);
        toast({ title: `Imported as ${result.name}`, tone: 'success' });
        setImportNote(
          removed.length === 0
            ? undefined
            : `${result.name}: Removed when shown: ${removed.join(', ')}`,
        );
      } else setImportError(result.message ?? 'Could not import the component.');
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'Could not import the component.');
    }
  };

  const rename = async (name: string): Promise<string | undefined> => {
    if (renaming === undefined) return undefined;
    if (renaming.kind === 'draft') {
      // Only the draft's name: it is stored with the draft's first Save.
      if (nameTaken(names, name)) return NAME_TAKEN;
      setEditing((current) =>
        current === undefined ? current : { ...current, component: { ...current.component, name } },
      );
      setRenaming(undefined);
      return undefined;
    }
    const result = await api.variables.renameComponent.call({
      ref: renaming.component.ref,
      name,
    });
    if (!result.ok) {
      return result.error.code === 'component-name-taken'
        ? NAME_TAKEN
        : (result.message ?? 'Could not rename the component.');
    }
    setRenaming(undefined);
    return undefined;
  };

  const dialogs = (
    <>
      {creating ? (
        <NewComponentDialog
          names={names}
          onCreate={(name) => {
            setCreating(false);
            open({ kind: 'draft' }, { name, ...NEW_COMPONENT });
          }}
          onCancel={() => {
            setCreating(false);
          }}
        />
      ) : null}
      {renaming === undefined ? null : (
        <NameDialog
          title="Rename component"
          initial={
            renaming.kind === 'saved' ? renaming.component.name : (editing?.component.name ?? '')
          }
          confirmLabel="Rename"
          failureText="Could not rename the component"
          check={(name) => {
            const current =
              renaming.kind === 'saved' ? renaming.component.name : (editing?.component.name ?? '');
            // Its own name (also in another case) is no clash.
            if (name.trim().toLowerCase() === current.toLowerCase()) return undefined;
            return nameTaken(names, name) ? NAME_TAKEN : undefined;
          }}
          onConfirm={rename}
          onCancel={() => {
            setRenaming(undefined);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== undefined}
        title={`Delete ${deleting?.name ?? ''}?`}
        message="Overlays can't use it afterwards. This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => {
          if (deleting === undefined) return;
          remove.mutate(
            { ref: deleting.ref },
            {
              onSuccess: (result) => {
                // Deleted from the editor: back to the table.
                if (result.ok && editing?.target.kind === 'saved') setEditing(undefined);
              },
              onSettled: () => {
                setDeleting(undefined);
              },
            },
          );
        }}
        onCancel={() => {
          setDeleting(undefined);
        }}
      />
    </>
  );

  if (editing !== undefined) {
    const { target } = editing;
    // The stored version from the list once it has it (it refreshes after a save).
    const stored =
      target.kind === 'saved'
        ? components.find((component) => component.ref === target.ref)
        : undefined;
    return (
      <>
        <ComponentEditor
          key={editing.key}
          target={target}
          component={stored === undefined ? editing.component : savedOf(stored)}
          readOnly={stored?.builtin === true}
          usedBy={stored?.usedBy ?? []}
          onBack={() => {
            setEditing(undefined);
          }}
          onCreated={(ref, saved) => {
            setEditing({ key: editing.key, target: { kind: 'saved', ref }, component: saved });
          }}
          onCopy={() => {
            openCopy(stored === undefined ? editing.component : savedOf(stored));
          }}
          onRename={() => {
            setRenaming(
              stored === undefined ? { kind: 'draft' } : { kind: 'saved', component: stored },
            );
          }}
          onDelete={() => {
            if (stored !== undefined) setDeleting(stored);
          }}
          onExport={download}
        />
        {dialogs}
      </>
    );
  }

  return (
    <div className={styles.page}>
      <PageActions>
        <Menu
          label="Component actions"
          items={[
            {
              label: 'Import...',
              onSelect: () => {
                fileInput.current?.click();
              },
            },
          ]}
        />
        <Button
          variant="primary"
          icon={Plus}
          onClick={() => {
            setCreating(true);
          }}
        >
          New component
        </Button>
      </PageActions>
      <input
        ref={fileInput}
        className={styles.hidden}
        type="file"
        accept=".json,application/json"
        aria-label="Import a component file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file !== undefined) void importFile(file);
        }}
      />
      {importError === undefined ? null : <Banner tone="danger">{importError}</Banner>}
      {importNote === undefined ? null : (
        <Banner
          tone="warning"
          action={
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setImportNote(undefined);
              }}
            >
              Dismiss
            </Button>
          }
        >
          {importNote}
        </Banner>
      )}
      <ComponentList
        components={components}
        onOpen={openSaved}
        onCopy={openCopy}
        onRename={(component) => {
          setRenaming({ kind: 'saved', component });
        }}
        onExport={(component) => {
          download(savedOf(component));
        }}
        onDelete={setDeleting}
      />
      {dialogs}
    </div>
  );
}
