import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  ApiError,
  Banner,
  Button,
  ConfirmDialog,
  Field,
  IconButton,
  Input,
  Select,
  useApi,
  useToast,
} from '@petalbot/ui-sdk';
import {
  addThemeToken,
  removeThemeToken,
  updateTheme,
  updateThemeToken,
  type FixedToken,
  type OwnToken,
  type ThemeInfo,
  type TokenGroup,
  type TokenKind,
} from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { themesKey } from './keys.ts';
import { GROUP_LABELS, KIND_OPTIONS } from './labels.ts';
import { NameDialog } from './NameDialog.tsx';
import { ThemeSample } from './ThemeSample.tsx';
import { TokenDialog } from './TokenDialog.tsx';
import styles from './themes.module.css';

const HEX = /^#[0-9a-f]{6}$/i;

export interface ThemeEditorProps {
  readonly theme: ThemeInfo;
  readonly fixed: readonly FixedToken[];
  readonly ownTokens: readonly OwnToken[];
  /** False: everything shows read-only (a mod without Edit themes). */
  readonly canEdit: boolean;
}

/**
 * One theme's token values (Save sends only the changed ones) and the own tokens, which all
 * themes share. The built-in theme is shown read-only.
 */
export function ThemeEditor({ theme, fixed, ownTokens, canEdit }: ThemeEditorProps) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [changed, setChanged] = useState<Readonly<Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<
    { readonly kind: 'add' } | { readonly kind: 'rename' | 'remove'; readonly token: string } | null
  >(null);
  const [removing, setRemoving] = useState(false);
  const readOnly = theme.builtIn || !canEdit;
  const values = { ...theme.values, ...changed };
  const dirty = Object.keys(changed).length > 0;

  const refresh = () => queryClient.invalidateQueries({ queryKey: themesKey });
  const fail = (title: string, error: unknown): void => {
    if (error instanceof ApiError && error.status === 401) return;
    toast({ title, description: errorText(error), tone: 'danger' });
  };

  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      // Only tokens the theme still has (a token may have gone since the edit).
      const known = Object.fromEntries(
        Object.entries(changed).filter(([name]) => Object.hasOwn(theme.values, name)),
      );
      await updateTheme(api, theme.id, { values: known });
      setChanged({});
      toast({ title: 'Saved', tone: 'success' });
      void refresh();
    } catch (error) {
      fail('Saving failed', error);
    } finally {
      setSaving(false);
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

  const valueField = (name: string, kind: TokenKind) => (
    <div key={name} className={styles.token}>
      <Field label={name}>
        <Input
          value={values[name] ?? ''}
          maxLength={200}
          disabled={readOnly || saving}
          onChange={(event) => {
            setChanged((current) => ({ ...current, [name]: event.target.value }));
          }}
        />
      </Field>
      {kind === 'color' && HEX.test(values[name] ?? '') ? (
        <input
          type="color"
          className={styles.picker}
          aria-label={`Pick ${name}`}
          value={values[name]}
          disabled={readOnly || saving}
          onChange={(event) => {
            setChanged((current) => ({ ...current, [name]: event.target.value }));
          }}
        />
      ) : null}
    </div>
  );

  const groups = (Object.keys(GROUP_LABELS) as TokenGroup[]).map((group) => ({
    group,
    tokens: fixed.filter((token) => token.group === group),
  }));

  return (
    <div className={styles.editor}>
      {theme.builtIn && canEdit ? (
        <Banner>
          <span>Built-in (read-only)</span>: duplicate it to make a theme of your own.
        </Banner>
      ) : null}
      <div className={styles.columns}>
        <form
          className={styles.form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {groups.map(({ group, tokens }) =>
            tokens.length === 0 ? null : (
              <fieldset key={group} className={styles.fieldset}>
                <legend>{GROUP_LABELS[group]}</legend>
                {tokens.map((token) => valueField(token.name, token.kind))}
              </fieldset>
            ),
          )}
          <fieldset className={styles.fieldset}>
            <legend>Own tokens</legend>
            {ownTokens.length === 0 ? (
              <p className={styles.muted}>None yet. Own tokens are shared by all themes.</p>
            ) : null}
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
                        setDialog({ kind: 'rename', token: token.name });
                      }}
                    />
                    <IconButton
                      label={`Remove ${token.name}`}
                      icon={Trash2}
                      onClick={() => {
                        setDialog({ kind: 'remove', token: token.name });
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
                    setDialog({ kind: 'add' });
                  }}
                >
                  Add token
                </Button>
              </div>
            ) : null}
          </fieldset>
          {readOnly ? null : (
            <div className={styles.actions}>
              <Button
                variant="ghost"
                disabled={!dirty || saving}
                onClick={() => {
                  setChanged({});
                }}
              >
                Discard
              </Button>
              <Button type="submit" variant="primary" loading={saving} disabled={!dirty}>
                Save
              </Button>
            </div>
          )}
        </form>
        <ThemeSample values={values} />
      </div>
      {dialog?.kind === 'add' ? (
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
      {dialog?.kind === 'rename' ? (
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
        open={dialog?.kind === 'remove'}
        title={`Remove ${dialog?.kind === 'remove' ? dialog.token : ''}?`}
        message="It is removed from every theme and from every overlay that overrides it. This cannot be undone."
        confirmLabel="Remove"
        tone="danger"
        busy={removing}
        onConfirm={() => {
          if (dialog?.kind !== 'remove') return;
          const name = dialog.token;
          setRemoving(true);
          void tokenAction('Removing the token failed', async () => {
            await removeThemeToken(api, name);
            setChanged((current) => renameKey(current, name, undefined));
          }).finally(() => {
            setRemoving(false);
            setDialog(null);
          });
        }}
        onCancel={() => {
          setDialog(null);
        }}
      />
    </div>
  );
}

/** Moves (`to`) or drops (`to` undefined) one key, keeping the others. */
function renameKey(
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
