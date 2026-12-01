import { useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import {
  EmptyState,
  LoadFailed,
  Spinner,
  useConnection,
  usePlugin,
  usePluginsFailed,
  usePluginsLoaded,
  useUser,
} from '@petalbot/ui-sdk';
import { PageActionsSlot } from '@petalbot/ui-sdk/host';
import { hasRole } from '../app/roles.ts';
import { pageKey } from '../shell/navigation.ts';
import { PageHeader } from '../shell/PageHeader.tsx';
import { NotRunning } from './NotRunning.tsx';
import { PluginBoundary } from './PluginBoundary.tsx';
import styles from './plugins.module.css';
import { useKnownPanels, usePanel } from './registry.ts';

/** `/p/<pluginId>/<path>`: a page contributed by a plugin bundle. */
export function PluginPage() {
  const params = useParams({ from: '/p/$pluginId/$' });
  const pluginId = params.pluginId;
  const path = params._splat ?? '';
  const info = usePlugin(pluginId);
  const state = usePanel(pluginId);
  const user = useUser();
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const known = useKnownPanels();
  const loaded = usePluginsLoaded();
  const failed = usePluginsFailed();
  const connection = useConnection();

  if (!info && !loaded && failed) {
    return (
      <div className={styles.center}>
        <LoadFailed
          what="the plugins"
          onRetry={() => {
            void connection.refreshPlugins();
          }}
        />
      </div>
    );
  }
  if (!info && !loaded) {
    return (
      <div className={styles.center}>
        <Spinner label="Loading plugins" />
      </div>
    );
  }
  if (!info) {
    return <EmptyState title="Unknown plugin">There is no plugin called "{pluginId}".</EmptyState>;
  }
  // While the page can't render (stopped, loading, failed), keep its header: the star still
  // unpins a pinned page and the gear still leads to the plugin's settings.
  const knownPage = known.get(pluginId)?.pages.find((candidate) => candidate.path === path);
  const placeholder = (body: ReactNode) => (
    <div className={styles.page}>
      <PageHeader
        title={knownPage?.title ?? info.name}
        pinKey={pageKey(pluginId, path)}
        settingsOf={info}
      />
      {body}
    </div>
  );
  if (info.state !== 'running') return placeholder(<NotRunning info={info} />);
  if (!info.panel) {
    return <EmptyState title="No pages">{pluginId} has no panel pages.</EmptyState>;
  }
  if (!state || state.status === 'loading') {
    return placeholder(
      <div className={styles.center}>
        <Spinner label={`Loading ${pluginId}`} />
      </div>,
    );
  }
  if (state.status === 'error') {
    return placeholder(
      <EmptyState title={`${pluginId} could not be loaded`}>{state.message}</EmptyState>,
    );
  }
  const page = state.panel.pages.find((candidate) => candidate.path === path);
  if (!page) {
    return (
      <EmptyState title="Page not found">
        {pluginId} has no page "{path}".
      </EmptyState>
    );
  }
  const Content = page.component ?? page.tabs[0]?.component;
  if (!Content) return null;
  if (!hasRole(user.role, page.minRole ?? 'owner')) {
    return <EmptyState title="Not allowed">This page is for owners.</EmptyState>;
  }
  return (
    <div className={styles.page}>
      <PageHeader title={page.title} pinKey={pageKey(pluginId, page.path)} settingsOf={info}>
        <div ref={setActions} className={styles.actions} />
      </PageHeader>
      <PageActionsSlot element={actions}>
        <PluginBoundary key={state.entry} pluginId={pluginId} label={page.title}>
          <Content />
        </PluginBoundary>
      </PageActionsSlot>
    </div>
  );
}
