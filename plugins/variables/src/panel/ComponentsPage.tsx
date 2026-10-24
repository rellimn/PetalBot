/**
 * The "Components" page: built-in and own components with the overlays that use them; new,
 * duplicate, rename, export, import and delete. Editing opens the editor in place of the list.
 */
import { useRef, useState } from 'react';
import { Badge, Banner, Button, Card, ConfirmDialog, Spinner, toast } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { SavedComponent } from '../component/index.ts';
import styles from '../panel.module.css';
import { ComponentEditor } from './ComponentEditor.tsx';
import { exportFile, parseExportFile } from './exchange.ts';
import { NameDialog } from './NameDialog.tsx';

type ComponentInfo = NonNullable<
  ReturnType<typeof api.variables.components.useQuery>['data']
>[number];

const NEW_COMPONENT: SavedComponent = {
  name: 'New component',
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

export function ComponentsPage() {
  const list = api.variables.components.useQuery();
  const [editing, setEditing] = useState<
    { readonly ref: string; readonly component: SavedComponent } | undefined
  >(undefined);
  const [renaming, setRenaming] = useState<ComponentInfo | undefined>(undefined);
  const [deleting, setDeleting] = useState<ComponentInfo | undefined>(undefined);
  const [importError, setImportError] = useState<string | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const remove = api.variables.deleteComponent.useMutation({
    error: 'Could not delete the component',
  });

  if (list.data === undefined) return <Spinner label="Loading components" />;

  if (editing !== undefined) {
    // The stored version from the list once it has it (it refreshes after a save).
    const stored = list.data.find((item) => item.ref === editing.ref);
    return (
      <ComponentEditor
        key={editing.ref}
        componentRef={editing.ref}
        component={stored === undefined ? editing.component : savedOf(stored)}
        onBack={() => {
          setEditing(undefined);
        }}
      />
    );
  }

  /** Creates the component under a free "<name>", "<name> 2", ... and opens it. */
  const createAndEdit = async (component: SavedComponent, base: string) => {
    for (let n = 1; n <= 20; n += 1) {
      const name = n === 1 ? base : `${base} ${String(n)}`;
      const result = await api.variables.createComponent.call({ ...component, name });
      if (result.ok) {
        setEditing({ ref: result.ref, component: { ...component, name } });
        return;
      }
      if (result.error.code !== 'component-name-taken') {
        toast({
          title: 'Could not create the component',
          description: result.message ?? '',
          tone: 'danger',
        });
        return;
      }
    }
  };

  const importFile = async (file: File) => {
    const parsed = parseExportFile(await file.text());
    if (!parsed.ok) {
      setImportError(parsed.error);
      return;
    }
    setImportError(undefined);
    const result = await api.variables.importComponent.call(parsed.component);
    if (result.ok) toast({ title: `Imported as ${result.name}`, tone: 'success' });
    else setImportError(result.message ?? 'Could not import the component.');
  };

  const rename = async (name: string): Promise<string | undefined> => {
    if (renaming === undefined) return undefined;
    const result = await api.variables.renameComponent.call({ ref: renaming.ref, name });
    if (!result.ok) {
      return result.error.code === 'component-name-taken'
        ? 'A component with this name exists.'
        : (result.message ?? 'Could not rename the component.');
    }
    setRenaming(undefined);
    return undefined;
  };

  return (
    <div className={styles.form}>
      <div className={styles.toolbar}>
        <Button
          variant="primary"
          onClick={() => {
            void createAndEdit(NEW_COMPONENT, NEW_COMPONENT.name);
          }}
        >
          New component
        </Button>
        <Button
          onClick={() => {
            fileInput.current?.click();
          }}
        >
          Import
        </Button>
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
      </div>
      {importError === undefined ? null : <Banner tone="danger">{importError}</Banner>}
      {list.data.map((component) => {
        const inUse = component.usedBy.length > 0;
        const saved = savedOf(component);
        return (
          <Card
            key={component.ref}
            title={component.name}
            actions={
              component.builtin ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => {
                      void createAndEdit(saved, `${component.name} copy`);
                    }}
                  >
                    Make a copy to edit
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      download(saved);
                    }}
                  >
                    Export
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditing({ ref: component.ref, component: saved });
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      void createAndEdit(saved, `${component.name} copy`);
                    }}
                  >
                    Duplicate
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setRenaming(component);
                    }}
                  >
                    Rename
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      download(saved);
                    }}
                  >
                    Export
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={inUse}
                    onClick={() => {
                      setDeleting(component);
                    }}
                  >
                    Delete
                  </Button>
                </>
              )
            }
          >
            {component.builtin ? <Badge>Built-in (read-only)</Badge> : null}
            {inUse ? (
              <>
                <p className={styles.usage}>
                  Used by: {component.usedBy.map((overlay) => overlay.name).join(', ')}
                </p>
                {component.builtin ? null : (
                  <p className={styles.usage}>
                    Pick another component in these overlays to delete it.
                  </p>
                )}
              </>
            ) : (
              <p className={styles.usage}>Not used</p>
            )}
          </Card>
        );
      })}
      {renaming === undefined ? null : (
        <NameDialog
          title="Rename component"
          initial={renaming.name}
          confirmLabel="Rename"
          failureText="Could not rename the component"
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
    </div>
  );
}
