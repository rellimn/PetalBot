import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Pencil, Star, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  ApiError,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  SelectionList,
  Spinner,
  useApi,
  usePermission,
  useToast,
} from '@petalbot/ui-sdk';
import {
  createTheme,
  deleteTheme,
  loadThemes,
  setActiveTheme,
  updateTheme,
  type ThemeInfo,
} from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { themesKey } from './keys.ts';
import { NameDialog } from './NameDialog.tsx';
import { ThemeEditor } from './ThemeEditor.tsx';
import styles from './themes.module.css';

/** Stream themes: everyone sees them; mods change them with Edit themes. */
export function ThemesPage() {
  return <ThemesContent />;
}

type Dialog = 'duplicate' | 'rename' | 'delete' | null;

function ThemesContent() {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: themesKey, queryFn: () => loadThemes(api) });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = usePermission('core.editThemes');

  const refresh = () => queryClient.invalidateQueries({ queryKey: themesKey });
  const fail = (title: string, error: unknown): void => {
    if (error instanceof ApiError && error.status === 401) return;
    toast({ title, description: errorText(error), tone: 'danger' });
  };

  let content: ReactNode;
  if (query.isPending) {
    content = <Spinner label="Loading the stream themes" />;
  } else if (query.isError) {
    content = (
      <EmptyState title="Stream themes could not be loaded">{errorText(query.error)}</EmptyState>
    );
  } else {
    const { themes, activeId } = query.data;
    const selected: ThemeInfo | undefined =
      themes.find((theme) => theme.id === (selectedId ?? activeId)) ?? themes[0];

    const makeActive = async (theme: ThemeInfo): Promise<void> => {
      try {
        await setActiveTheme(api, theme.id);
        toast({ title: `${theme.name} is active`, tone: 'success' });
        void refresh();
      } catch (error) {
        fail('Switching the theme failed', error);
      }
    };

    const remove = async (theme: ThemeInfo): Promise<void> => {
      setBusy(true);
      try {
        await deleteTheme(api, theme.id);
        setDialog(null);
        setSelectedId(null);
        toast({ title: `Deleted ${theme.name}`, tone: 'success' });
        void refresh();
      } catch (error) {
        setDialog(null);
        fail(`${theme.name} cannot be deleted`, error);
      } finally {
        setBusy(false);
      }
    };

    content = (
      <div className={styles.layout}>
        <SelectionList
          label="Themes"
          filterLabel="Filter themes"
          groups={[
            {
              items: themes.map((theme) => ({
                id: theme.id,
                label: theme.name,
                ...(theme.id === activeId ? { badge: <Badge tone="accent">Active</Badge> } : {}),
              })),
            },
          ]}
          selected={selected?.id}
          onSelect={setSelectedId}
        />
        {selected === undefined ? null : (
          <Card
            title={selected.name}
            actions={
              canEdit ? (
                <>
                  <Button
                    size="sm"
                    icon={Star}
                    disabled={selected.id === activeId}
                    onClick={() => {
                      void makeActive(selected);
                    }}
                  >
                    Make active
                  </Button>
                  <Button
                    size="sm"
                    icon={Copy}
                    onClick={() => {
                      setDialog('duplicate');
                    }}
                  >
                    Duplicate
                  </Button>
                  {selected.builtIn ? null : (
                    <>
                      <Button
                        size="sm"
                        icon={Pencil}
                        onClick={() => {
                          setDialog('rename');
                        }}
                      >
                        Rename
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        icon={Trash2}
                        onClick={() => {
                          setDialog('delete');
                        }}
                      >
                        Delete
                      </Button>
                    </>
                  )}
                </>
              ) : undefined
            }
          >
            {canEdit ? null : (
              <p className={styles.muted}>Mods can't edit themes (Admin &gt; Permissions).</p>
            )}
            {selected.usedBy.length > 0 ? (
              <p className={styles.muted}>
                Pinned by: {selected.usedBy.map((overlay) => overlay.name).join(', ')}
              </p>
            ) : null}
            <ThemeEditor
              key={selected.id}
              theme={selected}
              fixed={query.data.fixed}
              ownTokens={query.data.ownTokens}
              canEdit={canEdit}
            />
            {dialog === 'duplicate' ? (
              <NameDialog
                title={`Duplicate ${selected.name}`}
                confirmLabel="Duplicate"
                onConfirm={async (name) => {
                  const created = await createTheme(api, { name, from: selected.id });
                  setDialog(null);
                  setSelectedId(created.id);
                  void refresh();
                }}
                onCancel={() => {
                  setDialog(null);
                }}
              />
            ) : null}
            {dialog === 'rename' ? (
              <NameDialog
                title={`Rename ${selected.name}`}
                confirmLabel="Rename"
                initial={selected.name}
                onConfirm={async (name) => {
                  await updateTheme(api, selected.id, { name });
                  setDialog(null);
                  void refresh();
                }}
                onCancel={() => {
                  setDialog(null);
                }}
              />
            ) : null}
            <ConfirmDialog
              open={dialog === 'delete'}
              title={`Delete ${selected.name}?`}
              message="Overlays that follow the active theme are not affected."
              confirmLabel="Delete"
              tone="danger"
              busy={busy}
              onConfirm={() => {
                void remove(selected);
              }}
              onCancel={() => {
                setDialog(null);
              }}
            />
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Stream themes</h1>
      </header>
      <p className={styles.muted}>
        Overlays use the active theme unless an overlay pins another one (Admin {'>'} Overlays).
      </p>
      {content}
    </div>
  );
}
