/**
 * Stream themes: the themes on the left, the selected one's values as a save scope on the right.
 * Every in-page switch goes through the page's leave guard. Everyone sees them; mods change them
 * with Edit themes.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ListDetail,
  LoadFailed,
  SelectionList,
  Spinner,
  Toggletip,
  useApi,
  useLeave,
  usePermission,
  usePermissionsLoaded,
} from '@petalbot/ui-sdk';
import { createTheme, loadThemes, type ThemeInfo } from '../app/endpoints.ts';
import { PageHeader } from '../shell/PageHeader.tsx';
import { themesKey } from './keys.ts';
import { NameDialog } from './NameDialog.tsx';
import { ThemeEditor } from './ThemeEditor.tsx';
import styles from './themes.module.css';

/** "Petal copy", or the next free "Petal copy 2", "Petal copy 3", ... (names compare without case). */
export function copyName(names: readonly string[], name: string): string {
  const taken = new Set(names.map((existing) => existing.toLowerCase()));
  const base = `${name} copy`;
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${String(n)}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function ThemesPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: themesKey, queryFn: () => loadThemes(api) });
  const canEdit = usePermission('core.editThemes');
  // The note waits for the grants, so it doesn't flash before they arrive.
  const permissionsLoaded = usePermissionsLoaded();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // On narrow widths: whether the detail replaces the list.
  const [showDetail, setShowDetail] = useState(false);
  // Bumped when a draft is discarded, so the editor starts over from the stored theme.
  const [generation, setGeneration] = useState(0);
  // Bumped after duplicating or deleting: the focus goes to the shown editor.
  const [focusRequest, setFocusRequest] = useState(0);
  const [duplicating, setDuplicating] = useState<ThemeInfo | null>(null);
  const guard = useLeave();

  /** Every in-page switch: asks first (Save, Discard) while the editor holds unsaved changes. */
  const switchTo = (go: () => void) => {
    guard.leave((outcome) => {
      if (outcome === 'discarded') setGeneration((current) => current + 1);
      go();
    });
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: themesKey });

  const header = <PageHeader title="Stream themes" pinKey="/admin/themes" />;
  const note =
    canEdit || !permissionsLoaded ? null : (
      <p className={styles.permissionNote}>
        Mods can&apos;t edit themes.
        <Toggletip label="About editing themes">
          Only the owner can change this, under <a href="/admin/permissions">Permissions</a>.
        </Toggletip>
      </p>
    );

  if (query.data === undefined) {
    return (
      <div className={styles.page}>
        {header}
        {query.isError ? (
          <LoadFailed
            what="stream themes"
            onRetry={() => {
              void query.refetch();
            }}
          />
        ) : (
          <Spinner label="Loading the stream themes" />
        )}
      </div>
    );
  }

  const { themes, activeId, fixed, ownTokens } = query.data;
  // The first theme shown is the active one, then it stays: another tab switching the active
  // theme must not swap the editor (and drop its edits) under the user.
  if (selectedId === null) setSelectedId(activeId);
  const selected: ThemeInfo | undefined =
    themes.find((theme) => theme.id === (selectedId ?? activeId)) ?? themes[0];

  return (
    <div className={styles.page}>
      {header}
      {note}
      <ListDetail
        showDetail={showDetail}
        focusRequest={focusRequest}
        backLabel="Stream themes"
        onBack={() => {
          switchTo(() => {
            setShowDetail(false);
          });
        }}
        list={
          <SelectionList
            label="Themes"
            filterLabel="Filter themes"
            groups={[
              {
                items: themes.map((theme) => ({
                  id: theme.id,
                  label: theme.name,
                  ...(theme.id === activeId ? { hint: 'Active' } : {}),
                })),
              },
            ]}
            selected={selected?.id}
            onSelect={(id) => {
              // The theme already open: nothing to leave (on phones it opens again).
              if (id === selected?.id) {
                setShowDetail(true);
                return;
              }
              switchTo(() => {
                setSelectedId(id);
                setShowDetail(true);
              });
            }}
          />
        }
        detail={
          selected === undefined ? null : (
            <ThemeEditor
              key={`${selected.id}:${String(generation)}`}
              theme={selected}
              active={selected.id === activeId}
              fixed={fixed}
              ownTokens={ownTokens}
              canEdit={canEdit}
              onDuplicate={() => {
                setDuplicating(selected);
              }}
              onDeleted={() => {
                setSelectedId(null);
                setShowDetail(false);
                setFocusRequest((current) => current + 1);
              }}
            />
          )
        }
      />
      {duplicating === null ? null : (
        <NameDialog
          title={`Duplicate ${duplicating.name}`}
          confirmLabel="Duplicate"
          initial={copyName(
            themes.map((theme) => theme.name),
            duplicating.name,
          )}
          onConfirm={async (name) => {
            const created = await createTheme(api, { name, from: duplicating.id });
            // The list has the copy before the editor switches to it.
            await refresh();
            setDuplicating(null);
            // Asks about unsaved edits only now that there is a copy to switch to.
            switchTo(() => {
              setSelectedId(created.id);
              setShowDetail(true);
              setFocusRequest((current) => current + 1);
            });
          }}
          onCancel={() => {
            setDuplicating(null);
          }}
        />
      )}
    </div>
  );
}
