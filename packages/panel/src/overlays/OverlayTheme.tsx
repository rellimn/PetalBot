import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  ApiError,
  Button,
  Field,
  IconButton,
  Input,
  Select,
  useApi,
  useToast,
} from '@petalbot/ui-sdk';
import { loadThemes, updateOverlay, type OverlayInstance } from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import settingsStyles from '../settings/settings.module.css';
import { themesKey } from '../themes/keys.ts';
import { overlaysKey } from './keys.ts';
import styles from './overlays.module.css';

const ACTIVE = '';

/**
 * The instance's stream theme: follow the active one or pin one, plus token overrides. Works for
 * every overlay, also while its plugin is stopped; saved on its own.
 */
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
  const tokens = [
    ...(list?.fixed.map((token) => token.name) ?? []),
    ...(list?.ownTokens.map((token) => token.name) ?? []),
  ];
  const addable = tokens.filter((name) => !Object.hasOwn(overrides, name));
  const toAdd = addable.includes(adding) ? adding : (addable[0] ?? '');

  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      await updateOverlay(api, instance.id, { theme: { pinned, overrides } });
      toast({ title: 'Saved', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: overlaysKey });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        toast({ title: 'Saving failed', description: errorText(error), tone: 'danger' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className={settingsStyles.fieldset} disabled={saving}>
      <legend>Theme</legend>
      <Field label="Stream theme" help="Admin > Stream themes defines the themes.">
        <Select
          value={pinned ?? ACTIVE}
          options={[
            { value: ACTIVE, label: `Active theme (${active?.name ?? '...'})` },
            ...(list?.themes.map((theme) => ({ value: theme.id, label: theme.name })) ?? []),
          ]}
          onChange={(event) => {
            setPinned(event.target.value === ACTIVE ? null : event.target.value);
          }}
        />
      </Field>
      {Object.entries(overrides).map(([name, value]) => (
        <div key={name} className={styles.override}>
          <Field label={name}>
            <Input
              value={value}
              maxLength={200}
              placeholder={used?.values[name]}
              onChange={(event) => {
                setOverrides((current) => ({ ...current, [name]: event.target.value }));
              }}
            />
          </Field>
          <IconButton
            label={`Remove ${name}`}
            icon={Trash2}
            onClick={() => {
              setOverrides((current) =>
                Object.fromEntries(Object.entries(current).filter(([key]) => key !== name)),
              );
            }}
          />
        </div>
      ))}
      <div className={styles.override}>
        <Select
          aria-label="Token to override"
          value={toAdd}
          disabled={addable.length === 0}
          options={addable.map((name) => ({ value: name, label: name }))}
          onChange={(event) => {
            setAdding(event.target.value);
          }}
        />
        <Button
          size="sm"
          icon={Plus}
          disabled={toAdd === ''}
          onClick={() => {
            setOverrides((current) => ({ ...current, [toAdd]: used?.values[toAdd] ?? '' }));
          }}
        >
          Add override
        </Button>
      </div>
      <div className={styles.actions}>
        <Button
          variant="primary"
          loading={saving}
          onClick={() => {
            void save();
          }}
        >
          Save theme
        </Button>
      </div>
    </fieldset>
  );
}
