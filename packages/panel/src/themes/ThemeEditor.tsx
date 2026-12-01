/**
 * One stream theme as a save scope: its token values by group (each checked by its kind), the
 * own tokens all themes share, and a sample drawn with the edited values. The header holds the
 * "..." menu (Duplicate, Rename, Delete) and Make active. The built-in theme is read-only.
 */
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  ApiError,
  Button,
  ConfirmDialog,
  Field,
  IconButton,
  Input,
  Menu,
  Notification,
  Select,
  Surface,
  SurfaceSection,
  useApi,
  useToast,
  type MenuItem,
} from '@petalbot/ui-sdk';
import {
  addThemeToken,
  deleteTheme,
  removeThemeToken,
  setActiveTheme,
  updateTheme,
  updateThemeToken,
  type FixedToken,
  type OwnToken,
  type ThemeInfo,
  type ThemeList,
  type TokenGroup,
  type TokenKind,
} from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { themesKey } from './keys.ts';
import { GROUP_LABELS, KIND_OPTIONS } from './labels.ts';
import { NameDialog } from './NameDialog.tsx';
import { ThemeSample } from './ThemeSample.tsx';
import { checkTokenValue } from './token-check.ts';
import { TokenDialog } from './TokenDialog.tsx';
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
  /** Duplicate... was picked (the page asks for the name, after its leave guard). */
  readonly onDuplicate: () => void;
  readonly onDeleted: () => void;
}

type Dialog =
  | { readonly kind: 'rename-theme' | 'delete-theme' | 'add-token' }
  | { readonly kind: 'rename-token' | 'remove-token'; readonly token: string };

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
  const blocked = errors.values().next().value;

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
              themes: list.themes.map((entry) => (entry.id === updated.id ? updated : entry)),
            },
      );
      setChanged({});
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

  const tokenAction = async (title: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
      void refresh();
    } catch (error) {
      fail(title, error);
    }
  };

  const items: MenuItem[] = [];
  if (canEdit) {
    items.push({ label: 'Duplicate...', onSelect: onDuplicate });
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
            setDialog({ kind: 'rename-theme' });
          },
        },
        {
          label: 'Delete...',
          tone: 'danger',
          disabled: why !== undefined,
          ...(why === undefined ? {} : { hint: why }),
          onSelect: () => {
            setDialog({ kind: 'delete-theme' });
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
        {kind === 'color' && HEX.test(value) ? (
          <input
            type="color"
            className={styles.picker}
            aria-label={`Pick ${name}`}
            value={value}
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
                  <Menu label={`${theme.name} actions`} items={items} />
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
            <Notification
              tone="info"
              title="The built-in theme can't be changed. Duplicate it to make your own."
            />
          </SurfaceSection>
        ) : null}
        {theme.usedBy.length > 0 ? (
          <SurfaceSection>
            <p className={styles.inline}>
              Pinned by
              {theme.usedBy.map((overlay) => (
                <Link
                  key={overlay.id}
                  to="/admin/overlays/$instanceId"
                  params={{ instanceId: overlay.id }}
                >
                  {overlay.name}
                </Link>
              ))}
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
              <SurfaceSection title="Own Tokens">
                {ownTokens.length === 0 ? <p className={styles.muted}>None yet.</p> : null}
                {ownTokens.map((token) => (
                  <div key={token.name} className={styles.ownToken}>
                    {valueField(token.name, token.kind)}
                    {canEdit ? (
                      <>
                        <Select
                          aria-label={`Kind of ${token.name}`}
                          options={KIND_OPTIONS}
                          value={token.kind}
                          onChange={(event) => {
                            const kind = event.target.value as TokenKind;
                            void tokenAction('Changing the token failed', () =>
                              updateThemeToken(api, token.name, { kind }),
                            );
                          }}
                        />
                        <IconButton
                          label={`Rename ${token.name}`}
                          icon={Pencil}
                          onClick={() => {
                            setDialog({ kind: 'rename-token', token: token.name });
                          }}
                        />
                        <IconButton
                          label={`Remove ${token.name}`}
                          icon={Trash2}
                          onClick={() => {
                            setDialog({ kind: 'remove-token', token: token.name });
                          }}
                        />
                      </>
                    ) : null}
                  </div>
                ))}
                {canEdit ? (
                  <div>
                    <Button
                      size="sm"
                      icon={Plus}
                      onClick={() => {
                        setDialog({ kind: 'add-token' });
                      }}
                    >
                      Add token
                    </Button>
                  </div>
                ) : null}
              </SurfaceSection>
            </div>
            <div className={styles.sampleColumn}>
              <ThemeSample values={values} />
            </div>
          </div>
        </div>
      </Surface>
      {dialog?.kind === 'rename-theme' ? (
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
        open={dialog?.kind === 'delete-theme'}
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
      {dialog?.kind === 'add-token' ? (
        <TokenDialog
          onAdd={async (token) => {
            await addThemeToken(api, token);
            setDialog(null);
            void refresh();
          }}
          onCancel={() => {
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === 'rename-token' ? (
        <NameDialog
          title={`Rename ${dialog.token}`}
          confirmLabel="Rename"
          initial={dialog.token}
          maxLength={30}
          onConfirm={async (name) => {
            await updateThemeToken(api, dialog.token, { name });
            // A pending edit follows the token to its new name.
            setChanged((current) => renameKey(current, dialog.token, name));
            setDialog(null);
            void refresh();
          }}
          onCancel={() => {
            setDialog(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={dialog?.kind === 'remove-token'}
        title={`Remove ${dialog?.kind === 'remove-token' ? dialog.token : ''}?`}
        message="It is removed from every theme and from every overlay that overrides it. This cannot be undone."
        confirmLabel="Remove"
        tone="danger"
        busy={busy}
        onConfirm={() => {
          if (dialog?.kind !== 'remove-token') return;
          const name = dialog.token;
          setBusy(true);
          void tokenAction('Removing the token failed', async () => {
            await removeThemeToken(api, name);
            setChanged((current) => renameKey(current, name, undefined));
          }).finally(() => {
            setBusy(false);
            setDialog(null);
          });
        }}
        onCancel={() => {
          setDialog(null);
        }}
      />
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
