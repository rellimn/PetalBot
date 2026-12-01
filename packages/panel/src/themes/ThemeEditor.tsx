/**
 * One stream theme as a save scope: its token values by group (each checked by its kind), the
 * own tokens all themes share, and a sample drawn with the edited values. The header holds the
 * "..." menu (Duplicate, Rename, Delete) and Make active. The built-in theme is read-only.
 */
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  ApiError,
  Button,
  ConfirmDialog,
  Field,
  Input,
  Menu,
  Notification,
  Surface,
  SurfaceSection,
  useApi,
  useUser,
  useToast,
  type MenuItem,
} from '@petalbot/ui-sdk';
import {
  deleteTheme,
  setActiveTheme,
  updateTheme,
  type FixedToken,
  type OwnToken,
  type ThemeInfo,
  type ThemeList,
  type TokenGroup,
  type TokenKind,
} from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { themesKey } from './keys.ts';
import { GROUP_LABELS } from './labels.ts';
import { NameDialog } from './NameDialog.tsx';
import { OwnTokensDialog } from './OwnTokensDialog.tsx';
import { ThemeSample } from './ThemeSample.tsx';
import { blockedByTokens, checkTokenValue } from './token-check.ts';
import styles from './themes.module.css';

const HEX = /^#[0-9a-f]{6}$/i;

export interface ThemeEditorProps {
  readonly theme: ThemeInfo;
  /** The active theme: no Make active, no Delete. */
  readonly active: boolean;
  readonly fixed: readonly FixedToken[];
  readonly ownTokens: readonly OwnToken[];
  /** False: everything shows read-only (a mod without Edit themes). */
  readonly canEdit: boolean;
  /** Duplicate... was picked (the page asks for the name, then its leave guard). */
  readonly onDuplicate: () => void;
  readonly onDeleted: () => void;
}

type Dialog = 'rename-theme' | 'delete-theme' | 'own-tokens';

export function ThemeEditor({
  theme,
  active,
  fixed,
  ownTokens,
  canEdit,
  onDuplicate,
  onDeleted,
}: ThemeEditorProps) {
  const api = useApi();
  const owner = useUser().role === 'owner';
  const toast = useToast();
  const queryClient = useQueryClient();
  const [changed, setChanged] = useState<Readonly<Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = canEdit && !theme.builtIn;
  const values = { ...theme.values, ...changed };
  // Only tokens the theme still has (a token may have gone since the edit).
  const pending = Object.fromEntries(
    Object.entries(changed).filter(
      ([name, value]) => Object.hasOwn(theme.values, name) && theme.values[name] !== value,
    ),
  );
  const dirty = Object.keys(pending).length > 0;

  const kinds = new Map<string, TokenKind>([
    ...fixed.map((token) => [token.name, token.kind] as const),
    ...ownTokens.map((token) => [token.name, token.kind] as const),
  ]);
  // Values are checked as typed; stored ones are left alone.
  const errors = new Map<string, string>();
  for (const [name, value] of Object.entries(pending)) {
    const error = checkTokenValue(kinds.get(name) ?? 'other', value);
    if (error !== undefined) errors.set(name, error);
  }
  const blocked = blockedByTokens(errors);

  const refresh = () => queryClient.invalidateQueries({ queryKey: themesKey });
  const fail = (title: string, error: unknown): void => {
    if (error instanceof ApiError && error.status === 401) return;
    toast({ title, description: errorText(error), tone: 'danger' });
  };

  const save = async (): Promise<boolean> => {
    setSaving(true);
    try {
      const updated = await updateTheme(api, theme.id, { values: pending });
      // The stored values first, so the fields don't flash the old ones before the refetch.
      queryClient.setQueryData<ThemeList>(themesKey, (list) =>
        list === undefined
          ? list
          : {
              ...list,
              // The answer has the name and values only (no usedBy).
              themes: list.themes.map((entry) =>
                entry.id === updated.id
                  ? { ...entry, name: updated.name, values: updated.values }
                  : entry,
              ),
            },
      );
      setChanged({});
      toast({ title: 'Saved', tone: 'success' });
      void refresh();
      return true;
    } catch (error) {
      fail('Saving failed', error);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const makeActive = async (): Promise<void> => {
    setActivating(true);
    try {
      await setActiveTheme(api, theme.id);
      toast({ title: `${theme.name} is active`, tone: 'success' });
      await refresh();
    } catch (error) {
      fail('Switching the theme failed', error);
    } finally {
      setActivating(false);
    }
  };

  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      await deleteTheme(api, theme.id);
      setDialog(null);
      toast({ title: `Deleted ${theme.name}`, tone: 'success' });
      onDeleted();
      void refresh();
    } catch (error) {
      setDialog(null);
      fail(`${theme.name} cannot be deleted`, error);
    } finally {
      setBusy(false);
    }
  };

  const items: MenuItem[] = [];
  if (canEdit) {
    // The built-in theme has Duplicate as a visible button instead (its only way to change).
    if (!theme.builtIn) items.push({ label: 'Duplicate...', onSelect: onDuplicate });
    if (!theme.builtIn) {
      const pinnedBy = theme.usedBy.map((overlay) => overlay.name).join(', ');
      const why = active
        ? 'This is the active theme'
        : pinnedBy === ''
          ? undefined
          : `Pinned by ${pinnedBy}`;
      items.push(
        {
          label: 'Rename...',
          onSelect: () => {
            setDialog('rename-theme');
          },
        },
        {
          label: 'Delete...',
          tone: 'danger',
          disabled: why !== undefined,
          ...(why === undefined ? {} : { hint: why }),
          onSelect: () => {
            setDialog('delete-theme');
          },
        },
      );
    }
  }

  const valueField = (name: string, kind: TokenKind) => {
    const value = values[name] ?? '';
    const error = errors.get(name);
    return (
      <div key={name} className={styles.token}>
        <Field label={name} {...(error === undefined ? {} : { error })}>
          <Input
            value={value}
            maxLength={200}
            disabled={!editable || saving}
            onChange={(event) => {
              setChanged((current) => ({ ...current, [name]: event.target.value }));
            }}
          />
        </Field>
        {kind === 'color' ? (
          // Always there for colors (also while the typed value isn't one): it picks a valid one.
          <input
            type="color"
            className={styles.picker}
            aria-label={`Pick ${name}`}
            value={
              HEX.test(value)
                ? value
                : HEX.test(theme.values[name] ?? '')
                  ? theme.values[name]
                  : '#000000'
            }
            disabled={!editable || saving}
            onChange={(event) => {
              setChanged((current) => ({ ...current, [name]: event.target.value }));
            }}
          />
        ) : null}
      </div>
    );
  };

  const groups = (Object.keys(GROUP_LABELS) as TokenGroup[]).map((group) => ({
    group,
    tokens: fixed.filter((token) => token.group === group),
  }));

  return (
    <>
      <Surface
        title={theme.name}
        {...(canEdit
          ? {
              actions: (
                <>
                  {items.length === 0 ? null : (
                    <Menu label={`${theme.name} actions`} items={items} />
                  )}
                  {/* Make active comes and goes: on the inner edge of the built-in's Duplicate. */}
                  {active ? null : (
                    <Button
                      variant="tertiary"
                      loading={activating}
                      onClick={() => {
                        void makeActive();
                      }}
                    >
                      Make active
                    </Button>
                  )}
                  {theme.builtIn ? (
                    <Button variant="tertiary" onClick={onDuplicate}>
                      Duplicate...
                    </Button>
                  ) : null}
                </>
              ),
            }
          : {})}
        {...(editable
          ? {
              save: {
                dirty,
                saving,
                ...(blocked === undefined ? {} : { blocked }),
                onSave: save,
                onDiscard: () => {
                  setChanged({});
                },
              },
            }
          : {})}
      >
        {theme.builtIn && canEdit ? (
          <SurfaceSection>
            <Notification tone="info" title="The built-in theme can't be changed." />
          </SurfaceSection>
        ) : null}
        {theme.usedBy.length > 0 ? (
          <SurfaceSection>
            <p className={styles.inline}>
              Pinned by
              {/* Overlays is for owners: mods get the names without links. */}
              {owner ? (
                theme.usedBy.map((overlay) => (
                  <Link
                    key={overlay.id}
                    to="/admin/overlays/$instanceId"
                    params={{ instanceId: overlay.id }}
                  >
                    {overlay.name}
                  </Link>
                ))
              ) : (
                <span>{theme.usedBy.map((overlay) => overlay.name).join(', ')}</span>
              )}
            </p>
          </SurfaceSection>
        ) : null}
        <div className={styles.body}>
          <div className={styles.columns}>
            <div className={styles.values}>
              {groups.map(({ group, tokens }) =>
                tokens.length === 0 ? null : (
                  <SurfaceSection key={group} title={GROUP_LABELS[group]}>
                    {tokens.map((token) => valueField(token.name, token.kind))}
                  </SurfaceSection>
                ),
              )}
              <SurfaceSection
                title="Own Tokens"
                {...(canEdit
                  ? {
                      actions: (
                        <Button
                          size="sm"
                          onClick={() => {
                            setDialog('own-tokens');
                          }}
                        >
                          Manage...
                        </Button>
                      ),
                    }
                  : {})}
              >
                {ownTokens.length === 0 ? <p className={styles.muted}>None yet.</p> : null}
                {ownTokens.map((token) => valueField(token.name, token.kind))}
              </SurfaceSection>
            </div>
            <div className={styles.sampleColumn}>
              <ThemeSample values={values} />
            </div>
          </div>
        </div>
      </Surface>
      {dialog === 'rename-theme' ? (
        <NameDialog
          title={`Rename ${theme.name}`}
          confirmLabel="Rename"
          initial={theme.name}
          onConfirm={async (name) => {
            await updateTheme(api, theme.id, { name });
            setDialog(null);
            void refresh();
          }}
          onCancel={() => {
            setDialog(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'delete-theme'}
        title={`Delete ${theme.name}?`}
        message="Overlays that follow the active theme are not affected."
        confirmLabel="Delete"
        tone="danger"
        busy={busy}
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => {
          setDialog(null);
        }}
      />
      {dialog === 'own-tokens' ? (
        <OwnTokensDialog
          ownTokens={ownTokens}
          fixed={fixed}
          onChanged={refresh}
          onRenamed={(from, to) => {
            // A pending value follows its token to the new name.
            setChanged((current) => renameKey(current, from, to));
          }}
          onRemoved={(name) => {
            setChanged((current) => renameKey(current, name, undefined));
          }}
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
    </>
  );
}

/** Moves (`to`) or drops (`to` undefined) one key, keeping the others. */
export function renameKey(
  record: Readonly<Record<string, string>>,
  from: string,
  to: string | undefined,
): Readonly<Record<string, string>> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key !== from) next[key] = value;
    else if (to !== undefined) next[to] = value;
  }
  return next;
}
