/**
 * An overlay instance's Configuration surface: its name and either the generated form or the
 * plugin's own (controlled) configure form, saved together in one PATCH from one footer. The
 * plugin's form gets the draft, its issues against the config schema and `onChange`; this page
 * owns Save, Discard and the leave guard.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import type { z } from 'zod';
import {
  ApiError,
  Banner,
  Notification,
  Field,
  Input,
  Surface,
  SurfaceSection,
  sameValue,
  useApi,
  usePlugin,
  useToast,
} from '@petalbot/ui-sdk';
import { updateOverlay, type DeclaredOverlay, type OverlayInstance } from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { useKnownPanel } from '../plugins/registry.ts';
import { SchemaForm } from '../settings/SchemaForm.tsx';
import {
  missingErrors,
  numberErrors,
  patchOf,
  setPath,
  settingsFields,
  type FormValues,
} from '../settings/schema.ts';
import { formErrors, NO_ERRORS, type FormErrors } from './form-errors.ts';
import { overlaysKey } from './keys.ts';
import styles from './overlays.module.css';

type Config = Readonly<Record<string, unknown>>;

export interface OverlayConfigurationProps {
  readonly instance: OverlayInstance;
  /** The running plugin's declaration of this overlay; undefined while it is not running. */
  readonly declared: DeclaredOverlay | undefined;
}

export function OverlayConfiguration({ instance, declared }: OverlayConfigurationProps) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const plugin = usePlugin(instance.pluginId);
  const pluginRunning = plugin?.state === 'running';
  const pluginName = plugin?.name ?? instance.pluginId;
  const editable = pluginRunning && declared !== undefined;
  const fields = settingsFields(declared?.schema ?? null);
  // The plugin's own configure form, from its panel bundle (replaces the generated fields).
  const custom = useKnownPanel(instance.pluginId)?.overlays?.find(
    (overlay) => overlay.name === instance.overlay,
  );
  const ownForm = editable && custom !== undefined;
  /** The stored config as the plugin's form starts from it (undefined: it doesn't fit). */
  const storedDraft = (): Config | undefined => {
    if (custom === undefined) return undefined;
    const parsed = custom.config.safeParse(instance.config);
    return parsed.success ? parsed.data : undefined;
  };

  const [name, setName] = useState(instance.name);
  const [config, setConfig] = useState<FormValues>(instance.config);
  // null: untouched, so the form follows the stored config (also once a late panel bundle loads).
  const [edited, setEdited] = useState<Config | null>(null);
  const draft = edited ?? storedDraft();
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  // Server issues of the plugin's config, shown in its form until the next change.
  const [serverIssues, setServerIssues] = useState<readonly z.core.$ZodIssue[]>([]);
  const [saving, setSaving] = useState(false);

  // Number boxes with text that isn't a number and empty required fields (an instance starts
  // unconfigured) hold Save back.
  const generated = editable && custom === undefined;
  const numbers = generated ? numberErrors(fields, config) : new Map<string, string>();
  const missing = generated ? missingErrors(fields, config) : new Map<string, string>();
  const configErrors = new Map([...errors.config, ...missing, ...numbers]);
  const parsedDraft = ownForm && draft !== undefined ? custom.config.safeParse(draft) : undefined;
  const issues = [...(parsedDraft?.error?.issues ?? []), ...serverIssues];

  const nameDirty = name !== instance.name;
  // Compared as parsed, so a partial value whose defaults fill in the stored one is clean.
  const configDirty = ownForm
    ? edited !== null &&
      !sameValue(parsedDraft?.success === true ? parsedDraft.data : edited, storedDraft())
    : editable && !sameValue(config, instance.config);
  const dirty = nameDirty || configDirty;
  let blocked: string | undefined;
  if (name.trim() === '') blocked = 'Give the instance a name.';
  else if (ownForm && (draft === undefined || parsedDraft?.success !== true)) {
    blocked = 'Fix the configuration';
  } else blocked = missing.values().next().value ?? numbers.values().next().value;

  const save = async (): Promise<boolean> => {
    if (blocked !== undefined) return false;
    setSaving(true);
    try {
      let configPatch: Config | undefined;
      if (ownForm) {
        if (configDirty && parsedDraft?.success === true) configPatch = parsedDraft.data;
      } else if (editable) {
        // PATCH replaces the config: keep stored values the form cannot render (e.g. lists).
        configPatch = { ...instance.config, ...patchOf(fields, config) };
      }
      await updateOverlay(api, instance.id, {
        name: name.trim(),
        ...(configPatch === undefined ? {} : { config: configPatch }),
      });
      setErrors(NO_ERRORS);
      setServerIssues([]);
      setName(name.trim());
      setEdited(null);
      toast({ title: 'Saved', tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: overlaysKey });
      return true;
    } catch (error) {
      const mapped = formErrors(error, ownForm ? [] : fields);
      if (mapped) {
        if (ownForm && error instanceof ApiError) {
          // The plugin's form shows its config issues by its own fields.
          const own = error.issues
            .filter((issue) => issue.path[0] === 'config' && issue.path.length > 1)
            .map((issue) => ({
              code: 'custom' as const,
              path: issue.path.slice(1).map(String),
              message: issue.message,
              input: undefined,
            }));
          setServerIssues(own);
          const rest = error.issues
            .filter((issue) => !(issue.path[0] === 'config' && issue.path.length > 1))
            .filter((issue) => !(issue.path[0] === 'name' && issue.path.length === 1));
          setErrors({
            ...(mapped.name === undefined ? {} : { name: mapped.name }),
            config: new Map(),
            ...(rest.length > 0 ? { form: rest.map((issue) => issue.message).join(' ') } : {}),
          });
        } else setErrors(mapped);
      } else if (!(error instanceof ApiError && error.status === 401)) {
        toast({ title: 'Saving failed', description: errorText(error), tone: 'danger' });
      }
      return false;
    } finally {
      setSaving(false);
    }
  };

  let configuration: ReactNode;
  if (!pluginRunning) {
    configuration = (
      <Banner>
        {pluginName} is not running. The configuration and the preview are available while it runs.
      </Banner>
    );
  } else if (!declared) {
    configuration = (
      <Banner tone="warning">
        {pluginName} no longer declares the overlay &quot;{instance.overlay}&quot;. Delete this
        instance or update the plugin.
      </Banner>
    );
  } else if (custom !== undefined) {
    const Configure = custom.configure;
    // Stored settings the plugin's current form can't read (an older version's): say so, the
    // form only shows its empty state.
    const outdated =
      edited === null && storedDraft() === undefined && Object.keys(instance.config).length > 0;
    configuration = (
      <>
        {outdated ? (
          <Notification tone="warning" title="The saved settings no longer fit this overlay.">
            Fill them in again and save.
          </Notification>
        ) : null}
        <Configure
          value={draft}
          onChange={(next) => {
            setEdited(next);
            setServerIssues([]);
          }}
          issues={issues}
          disabled={saving}
          instanceId={instance.id}
        />
      </>
    );
  } else if (fields.length === 0) {
    configuration = <p className={styles.muted}>This overlay has no settings.</p>;
  } else {
    configuration = (
      <SchemaForm
        fields={fields}
        values={config}
        errors={configErrors}
        disabled={saving}
        onChange={(path, value) => {
          setConfig((current) => setPath(current, path, value));
        }}
      />
    );
  }

  return (
    <Surface
      title="Configuration"
      save={{
        dirty,
        saving,
        ...(blocked === undefined ? {} : { blocked }),
        onSave: save,
        onDiscard: () => {
          setName(instance.name);
          setConfig(instance.config);
          setEdited(null);
          setErrors(NO_ERRORS);
          setServerIssues([]);
        },
      }}
    >
      <SurfaceSection>
        {errors.form === undefined ? null : <Banner tone="danger">{errors.form}</Banner>}
        <Field
          label="Name"
          {...(errors.name === undefined
            ? name.trim() === '' && nameDirty
              ? { error: 'Give the instance a name.' }
              : {}
            : { error: errors.name })}
        >
          <Input
            value={name}
            maxLength={40}
            disabled={saving}
            onChange={(event) => {
              setName(event.target.value);
              if (errors.name !== undefined) {
                setErrors({
                  config: errors.config,
                  ...(errors.form === undefined ? {} : { form: errors.form }),
                });
              }
            }}
          />
        </Field>
      </SurfaceSection>
      <SurfaceSection>{configuration}</SurfaceSection>
    </Surface>
  );
}
