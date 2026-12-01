import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import {
  ApiError,
  Banner,
  EmptyState,
  LoadFailed,
  Menu,
  sameValue,
  Spinner,
  Surface,
  SurfaceSection,
  useApi,
  usePlugin,
  usePluginsLoaded,
  useToast,
  type PluginInfo,
} from '@petalbot/ui-sdk';
import { SecretRow } from '@petalbot/ui-sdk/host';
import { loadSecrets, loadSettings, saveSettings, type PluginSettings } from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { PluginBoundary } from '../plugins/PluginBoundary.tsx';
import { usePanel } from '../plugins/registry.ts';
import { SchemaForm } from './SchemaForm.tsx';
import {
  fieldPaths,
  patchOf,
  setPath,
  settingsFields,
  withFieldErrors,
  type FieldSpec,
  type FormValues,
} from './schema.ts';
import { pluginLabel } from '../shell/navigation.ts';
import styles from './settings.module.css';

export const settingsKey = (pluginId: string) => ['settings', pluginId] as const;
export const secretsKey = (pluginId: string) => ['secrets', pluginId] as const;

/** System > Settings > a plugin: its settings form and secrets (inside `SettingsLayout`). */
export function SettingsPage() {
  const { pluginId } = useParams({ from: '/settings/$pluginId' });
  const info = usePlugin(pluginId);
  const loaded = usePluginsLoaded();
  const panel = usePanel(pluginId);
  const name = info?.name ?? pluginLabel(pluginId);
  // Until the plugin list (and a running plugin's bundle) arrived, it isn't known whether this is
  // a platform, a stopped plugin or one with its own form: show nothing that may switch.
  const bundlePending =
    info?.state === 'running' &&
    info.panel !== undefined &&
    (panel === undefined || panel.status === 'loading');
  if ((info === undefined && !loaded) || bundlePending) {
    return <Spinner label="Loading settings" />;
  }
  if (info?.accounts === true) {
    // A platform's whole setup is on Accounts; Settings only points there.
    return (
      <Surface title={name}>
        <SurfaceSection>
          <p className={styles.note}>
            {name} is set up under <Link to="/admin/accounts">Accounts</Link>.
          </p>
        </SurfaceSection>
      </Surface>
    );
  }
  return <PluginSettingsPage key={pluginId} pluginId={pluginId} name={name} info={info} />;
}

function PluginSettingsPage({
  pluginId,
  name,
  info,
}: {
  readonly pluginId: string;
  readonly name: string;
  readonly info: PluginInfo | undefined;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const panel = usePanel(pluginId);
  const query = useQuery({
    queryKey: settingsKey(pluginId),
    queryFn: () => loadSettings(api, pluginId),
  });
  const secrets = useQuery({
    queryKey: secretsKey(pluginId),
    queryFn: () => loadSecrets(api, pluginId),
  });
  const secretsSurface =
    secrets.data === undefined ? (
      secrets.isError ? (
        <LoadFailed
          what="the secrets"
          onRetry={() => {
            void secrets.refetch();
          }}
        />
      ) : null
    ) : secrets.data.length > 0 ? (
      <Surface title="Secrets">
        <SurfaceSection>
          {secrets.data.map((secret) => (
            <SecretRow
              key={secret.name}
              pluginId={pluginId}
              name={secret.name}
              label={secret.label}
            />
          ))}
        </SurfaceSection>
      </Surface>
    ) : null;

  let content: ReactNode;
  if (query.data === undefined) {
    content = query.isError ? (
      <LoadFailed
        what="the settings"
        onRetry={() => {
          void query.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading settings" />
    );
  } else if (query.data.schema === null) {
    content = secrets.isPending ? (
      <Spinner label="Loading settings" />
    ) : (
      (secretsSurface ?? <EmptyState title="No settings">{name} has no settings.</EmptyState>)
    );
  } else {
    const Custom =
      info?.state === 'running' && panel?.status === 'ready' ? panel.panel.settings : undefined;
    const settings = query.data;
    const form = Custom ? (
      <Surface title={name}>
        <SurfaceSection>
          <PluginBoundary pluginId={pluginId} label="Settings">
            <Custom
              values={settings.values}
              schema={settings.schema}
              save={async (patch) => {
                const saved = await saveSettings(api, pluginId, patch);
                queryClient.setQueryData(settingsKey(pluginId), { ...settings, values: saved });
                return saved;
              }}
            />
          </PluginBoundary>
        </SurfaceSection>
      </Surface>
    ) : (
      <GeneratedSettings pluginId={pluginId} name={name} settings={settings} />
    );
    content = (
      <>
        {form}
        {secretsSurface}
      </>
    );
  }
  return (
    <>
      {info && info.state !== 'running' ? (
        <Banner tone="warning">{`${name} isn't running, so changes apply when it starts.`}</Banner>
      ) : null}
      {content}
    </>
  );
}

function GeneratedSettings({
  pluginId,
  name,
  settings,
}: {
  readonly pluginId: string;
  readonly name: string;
  readonly settings: PluginSettings;
}) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const fields = settingsFields(settings.schema);
  const [values, setValues] = useState<FormValues>(settings.values);
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /** True once stored (the leave dialog's Save goes on then). */
  const save = async (): Promise<boolean> => {
    setSaving(true);
    setFormError(null);
    try {
      const saved = await saveSettings(api, pluginId, patchOf(fields, values));
      setValues(saved);
      setErrors(new Map());
      queryClient.setQueryData(settingsKey(pluginId), { ...settings, values: saved });
      toast({ title: 'Settings saved', tone: 'success' });
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'validation') {
        setErrors(new Map(error.issues.map((issue) => [issue.path.join('.'), issue.message])));
        const known = new Set(fieldPaths(fields));
        const other = error.issues
          .filter((issue) => !known.has(issue.path.join('.')))
          .map((issue) => issue.message);
        setFormError(other.length > 0 ? other.join(' ') : 'Some values are not valid.');
      } else if (!(error instanceof ApiError && error.status === 401)) {
        // A 401 shows the session notice; the input stays as typed.
        toast({ title: 'Saving failed', description: errorText(error), tone: 'danger' });
      }
      return false;
    } finally {
      setSaving(false);
    }
  };

  const dirty = !sameValue(values, settings.values);
  const shownErrors = withFieldErrors(errors, fields, values);
  const [firstError] = shownErrors.values();
  const blocked = shownErrors.size > 1 ? `Fix ${String(shownErrors.size)} values` : firstError;
  const defaults = withDefaults(fields, values);
  return (
    <Surface
      title={name}
      actions={
        // Reset all is the menu's only item, so the menu shows only while it can do something.
        sameValue(defaults, values) ? undefined : (
          <Menu
            label={`${name} settings actions`}
            items={[
              {
                label: 'Reset all to defaults',
                disabled: saving,
                onSelect: () => {
                  setValues(defaults);
                  setErrors(new Map());
                },
              },
            ]}
          />
        )
      }
      save={{
        dirty,
        saving,
        ...(blocked === undefined ? {} : { blocked }),
        onSave: save,
        onDiscard: () => {
          setValues(settings.values);
          setErrors(new Map());
          setFormError(null);
        },
      }}
    >
      <SurfaceSection>
        <form
          className={styles.form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (dirty && firstError === undefined) void save();
          }}
        >
          {formError === null ? null : <Banner tone="danger">{formError}</Banner>}
          <SchemaForm
            fields={fields}
            values={values}
            errors={shownErrors}
            disabled={saving}
            onChange={(path, value) => {
              setValues((current) => setPath(current, path, value));
              // An edited field no longer shows (or blocks Save with) its old error.
              const key = path.join('.');
              setErrors((current) => {
                if (!current.has(key)) return current;
                const next = new Map(current);
                next.delete(key);
                return next;
              });
            }}
          />
        </form>
      </SurfaceSection>
    </Surface>
  );
}

/** `values` with every field that declares a default set to it (nested objects field by field). */
function withDefaults(fields: readonly FieldSpec[], values: FormValues): FormValues {
  let next = values;
  const visit = (specs: readonly FieldSpec[]) => {
    for (const field of specs) {
      if (field.kind === 'object') visit(field.fields);
      else if (field.hasDefault && field.kind !== 'unsupported') {
        next = setPath(next, field.path, field.defaultValue);
      }
    }
  };
  visit(fields);
  return next;
}
