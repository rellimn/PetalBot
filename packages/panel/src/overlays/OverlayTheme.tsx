/**
 * The instance's Theme surface: follow the active stream theme or pin one, plus token overrides
 * checked by their kind. Works for every overlay, also while its plugin is stopped; a save scope
 * of its own.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  ApiError,
  Button,
  Field,
  IconButton,
  Input,
  LoadFailed,
  Select,
  Spinner,
  Surface,
  SurfaceSection,
  sameValue,
  useApi,
  useToast,
} from '@petalbot/ui-sdk';
import {
  loadThemes,
  updateOverlay,
  type OverlayInstance,
  type TokenKind,
} from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { themesKey } from '../themes/keys.ts';
import { checkTokenValue } from '../themes/token-check.ts';
import { overlaysKey } from './keys.ts';
import styles from './overlays.module.css';

const ACTIVE = '';

export function OverlayTheme({ instance }: { readonly instance: OverlayInstance }) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const themes = useQuery({ queryKey: themesKey, queryFn: () => loadThemes(api) });
  const [pinned, setPinned] = useState<string | null>(instance.theme.pinned);
  const [overrides, setOverrides] = useState<Readonly<Record<string, string>>>(
    instance.theme.overrides,
  );
  const [adding, setAdding] = useState('');
  const [saving, setSaving] = useState(false);

  const list = themes.data;
  const active = list?.themes.find((theme) => theme.id === list.activeId);
  const used = list?.themes.find((theme) => theme.id === pinned) ?? active;
  const kinds = new Map<string, TokenKind>([
    ...(list?.fixed.map((token) => [token.name, token.kind] as const) ?? []),
    ...(list?.ownTokens.map((token) => [token.name, token.kind] as const) ?? []),
  ]);
  const addable = [...kinds.keys()].filter((name) => !Object.hasOwn(overrides, name));
  const toAdd = addable.includes(adding) ? adding : (addable[0] ?? '');

  const errors = new Map<string, string>();
  if (list !== undefined) {
    for (const [name, value] of Object.entries(overrides)) {
      const kind = kinds.get(name);
      // A token renamed or removed meanwhile: the server would refuse the whole setting.
      // Stored values are only checked once edited (as on Stream themes): an old value the
      // browser rejects must not block changing the pin.
      const stored = instance.theme.overrides[name] === value;
      const error =
        kind === undefined
          ? 'This token no longer exists'
          : stored
            ? undefined
            : checkTokenValue(kind, value);
      if (error !== undefined) errors.set(name, error);
    }
  }
  const blocked = errors.values().next().value;
  const dirty = !sameValue({ pinned, overrides }, instance.theme);

  const save = async (): Promise<boolean> => {
    if (blocked !== undefined) return false;
    setSaving(true);
    try {
      await updateOverlay(api, instance.id, { theme: { pinned, overrides } });
      toast({ title: 'Saved', tone: 'success' });
      // The themes' "Pinned by" lists change with the pin.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: overlaysKey }),
        queryClient.invalidateQueries({ queryKey: themesKey }),
      ]);
      return true;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        toast({ title: 'Saving failed', description: errorText(error), tone: 'danger' });
      }
      return false;
    } finally {
      setSaving(false);
    }
  };

  let content;
  if (list === undefined) {
    content = (
      <SurfaceSection>
        {themes.isError ? (
          <LoadFailed
            what="stream themes"
            onRetry={() => {
              void themes.refetch();
            }}
          />
        ) : (
          <Spinner label="Loading the stream themes" />
        )}
      </SurfaceSection>
    );
  } else {
    content = (
      <>
        <SurfaceSection>
          <div className={styles.themePick}>
            <Field label="Stream theme">
              <Select
                value={pinned ?? ACTIVE}
                disabled={saving}
                options={[
                  { value: ACTIVE, label: `Active theme (${active?.name ?? '...'})` },
                  ...list.themes.map((theme) => ({ value: theme.id, label: theme.name })),
                ]}
                onChange={(event) => {
                  setPinned(event.target.value === ACTIVE ? null : event.target.value);
                }}
              />
            </Field>
            <Link to="/admin/themes" className={styles.themeLink}>
              Stream themes
            </Link>
          </div>
        </SurfaceSection>
        <SurfaceSection title="Overrides">
          {Object.entries(overrides).map(([name, value]) => {
            const error = errors.get(name);
            return (
              <div key={name} className={styles.override}>
                <Field label={name} {...(error === undefined ? {} : { error })}>
                  <Input
                    value={value}
                    maxLength={200}
                    disabled={saving}
                    placeholder={used?.values[name]}
                    onChange={(event) => {
                      setOverrides((current) => ({ ...current, [name]: event.target.value }));
                    }}
                  />
                </Field>
                <IconButton
                  label={`Remove ${name}`}
                  icon={Trash2}
                  variant="ghost"
                  disabled={saving}
                  onClick={() => {
                    setOverrides((current) =>
                      Object.fromEntries(Object.entries(current).filter(([key]) => key !== name)),
                    );
                  }}
                />
              </div>
            );
          })}
          <div className={styles.addOverride}>
            <Select
              aria-label="Token to override"
              value={toAdd}
              disabled={addable.length === 0 || saving}
              options={addable.map((name) => ({ value: name, label: name }))}
              onChange={(event) => {
                setAdding(event.target.value);
              }}
            />
            <Button
              size="sm"
              icon={Plus}
              disabled={toAdd === '' || saving}
              onClick={() => {
                setOverrides((current) => ({ ...current, [toAdd]: used?.values[toAdd] ?? '' }));
              }}
            >
              Override a token
            </Button>
          </div>
        </SurfaceSection>
      </>
    );
  }

  return (
    <Surface
      title="Theme"
      save={{
        dirty,
        saving,
        ...(blocked === undefined ? {} : { blocked }),
        onSave: save,
        onDiscard: () => {
          setPinned(instance.theme.pinned);
          setOverrides(instance.theme.overrides);
        },
      }}
    >
      {content}
    </Surface>
  );
}
