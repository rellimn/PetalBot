import type { z } from 'zod';
import { choiceOf } from '@petalbot/sdk';
import {
  Button,
  Card,
  Spinner,
  usePlugin,
  useUser,
  type PanelWidget,
  usePluginsLoaded,
} from '@petalbot/ui-sdk';
import type { WidgetInstance } from '../app/endpoints.ts';
import { hasRole } from '../app/roles.ts';
import { PluginBoundary } from '../plugins/PluginBoundary.tsx';
import { useKnownPanel, usePanel } from '../plugins/registry.ts';
import { useChoices } from '@petalbot/ui-sdk/host';
import styles from './dashboard.module.css';

/** A widget that can't show: titled like the others, with why underneath. */
function Placeholder({ title, text }: { readonly title: string; readonly text: string }) {
  return (
    <Card title={title} className={styles.placeholder}>
      <p>{text}</p>
    </Card>
  );
}

/**
 * The label of the config's first choice() field ("Deaths"), so instances can be told apart;
 * the widget's own title when there is none, "<Title> (deleted)" when the choice is gone.
 */
function useInstanceTitle(
  widget: PanelWidget | undefined,
  config: Readonly<Record<string, unknown>> | undefined,
  title: string,
): string {
  const field = Object.entries<z.core.$ZodType>(widget?.config?.shape ?? {})
    .map(([key, schema]) => ({ key, rpc: choiceOf(schema) }))
    .find((entry) => entry.rpc !== undefined);
  const choices = useChoices(field?.rpc);
  const value = field ? config?.[field.key] : undefined;
  if (typeof value !== 'string' || choices.data === undefined) return title;
  const label = choices.data.find((choice) => choice.value === value)?.label;
  return label ?? `${title} (deleted)`;
}

export interface WidgetFrameProps {
  readonly instance: WidgetInstance;
  /** Opens the configure dialog. Omitted inside the editor preview, which is inert. */
  readonly onConfigure?: () => void;
}

/** One placed widget. Missing or stopped widgets keep their slot as a muted placeholder. */
export function WidgetFrame({ instance, onConfigure }: WidgetFrameProps) {
  const info = usePlugin(instance.plugin);
  const pluginsLoaded = usePluginsLoaded();
  const state = usePanel(instance.plugin);
  const known = useKnownPanel(instance.plugin);
  const user = useUser();
  const loaded = state?.status === 'ready' ? state.panel : undefined;
  const widget = (loaded ?? known)?.widgets.find((candidate) => candidate.id === instance.widget);
  const title = useInstanceTitle(
    widget,
    instance.config,
    widget?.title ?? `${instance.plugin} / ${instance.widget}`,
  );

  // Before the plugin list arrived, "not running" would only flash.
  if (info === undefined && !pluginsLoaded) {
    return (
      <Card title={title}>
        <Spinner label={`Loading ${title}`} />
      </Card>
    );
  }
  // A removed plugin leaves its placed widgets behind; say so, the user may remove them.
  if (info === undefined) return <Placeholder title={title} text="Plugin not installed." />;
  if (info.state !== 'running') return <Placeholder title={title} text="Plugin not running." />;
  if (!state || state.status === 'loading') {
    return (
      <Card title={title}>
        <Spinner label={`Loading ${title}`} />
      </Card>
    );
  }
  if (state.status === 'error') return <Placeholder title={title} text="Could not be loaded." />;
  const current = state.panel.widgets.find((candidate) => candidate.id === instance.widget);
  if (!current) return <Placeholder title={title} text="This widget no longer exists." />;
  if (!hasRole(user.role, current.minRole ?? 'owner')) {
    return <Placeholder title={title} text="Not available to you." />;
  }
  // The component only ever gets a config that parses (with defaults applied).
  const parsed = current.config?.safeParse(instance.config ?? {});
  if (parsed !== undefined && !parsed.success) {
    return (
      <Card title={title} className={styles.placeholder}>
        <p>Needs configuration</p>
        {onConfigure ? (
          <Button size="sm" onClick={onConfigure}>
            Configure
          </Button>
        ) : null}
      </Card>
    );
  }
  return (
    <Card title={title}>
      <PluginBoundary key={state.entry} pluginId={instance.plugin} label={current.title}>
        <current.component config={parsed?.data ?? {}} instanceId={instance.id} />
      </PluginBoundary>
    </Card>
  );
}
