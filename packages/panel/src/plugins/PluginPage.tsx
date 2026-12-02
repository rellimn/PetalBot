import { useLocation, useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import type { Role } from '@petalbot/sdk';
import {
  EmptyState,
  LoadFailed,
  Spinner,
  Tabs,
  useConnection,
  useLeave,
  usePlugin,
  usePluginsFailed,
  usePluginsLoaded,
  useUser,
  type PanelDefinition,
  type PanelPage,
  type PanelTab,
} from '@petalbot/ui-sdk';
import { PageActionsSlot } from '@petalbot/ui-sdk/host';
import { usePreferences } from '../app/preferences.ts';
import { hasRole } from '../app/roles.ts';
import { pageKey } from '../shell/navigation.ts';
import { PageHeader } from '../shell/PageHeader.tsx';
import { NotRunning } from './NotRunning.tsx';
import { PluginBoundary } from './PluginBoundary.tsx';
import styles from './plugins.module.css';
import { useKnownPanels, usePanel } from './registry.ts';

interface Located {
  readonly page: PanelPage;
  /** The tab shown, for a page with tabs (the first one on the bare page URL). */
  readonly tab: PanelTab | undefined;
}

/** The page (and tab) at `path`: `<page>` or `<page>/<tab>`. */
function locate(panel: PanelDefinition | undefined, path: string): Located | undefined {
  for (const page of panel?.pages ?? []) {
    if (page.path === path) return { page, tab: page.tabs?.[0] };
    if (page.tabs && path.startsWith(`${page.path}/`)) {
      const rest = path.slice(page.path.length + 1);
      const tab = page.tabs.find((candidate) => candidate.path === rest);
      if (tab) return { page, tab };
    }
  }
  return undefined;
}

/**
 * Where `redirects` send an old page path, and where the plugin's root (`/p/<plugin>`) goes: its
 * first page the user's role may open. An absolute panel path, or undefined.
 */
function redirectOf(
  panel: PanelDefinition | undefined,
  pluginId: string,
  path: string,
  role: Role,
): string | undefined {
  if (!panel || locate(panel, path)) return undefined;
  if (path === '') {
    const first = panel.pages.find((page) => hasRole(role, page.minRole ?? 'owner'));
    return first === undefined ? undefined : pageKey(pluginId, first.path);
  }
  const target = Object.hasOwn(panel.redirects, path) ? panel.redirects[path] : undefined;
  if (target === undefined) return undefined;
  return target.startsWith('/') ? target : pageKey(pluginId, target);
}

/** `/p/<pluginId>/<path>`: a page contributed by a plugin bundle. */
export function PluginPage() {
  const params = useParams({ from: '/p/$pluginId/$' });
  const pluginId = params.pluginId;
  // `/p/<plugin>/` and `/p/<plugin>` both mean the plugin's root.
  const path = (params._splat ?? '').replace(/\/$/, '');
  const info = usePlugin(pluginId);
  const state = usePanel(pluginId);
  const user = useUser();
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const known = useKnownPanels();
  const loaded = usePluginsLoaded();
  const failed = usePluginsFailed();
  const connection = useConnection();
  const router = useRouter();
  const preferences = usePreferences();
  const { searchStr, hash } = useLocation();
  const redirect = redirectOf(known.get(pluginId), pluginId, path, user.role);
  useEffect(() => {
    if (redirect === undefined) return;
    // The old URL's query and fragment go along, unless the target brings its own.
    const href =
      redirect +
      (redirect.includes('?') || redirect.includes('#') ? '' : searchStr) +
      (redirect.includes('#') || hash === '' ? '' : `#${hash}`);
    void router.navigate({ href, replace: true });
  }, [redirect, router, searchStr, hash]);
  if (redirect !== undefined) return null;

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
  const knownPage = locate(known.get(pluginId), path)?.page;
  // Until the page is known, the URL may not name a page (an old path, a tab): the star only
  // unpins a pin of this URL and never pins it.
  const rawKey = pageKey(pluginId, path);
  const placeholderPin = knownPage
    ? pageKey(pluginId, knownPage.path)
    : preferences.pinned.includes(rawKey)
      ? rawKey
      : undefined;
  const placeholder = (body: ReactNode) => (
    <div className={styles.page}>
      <PageHeader title={knownPage?.title ?? info.name} pinKey={placeholderPin} settingsOf={info} />
      {body}
    </div>
  );
  if (info.state !== 'running') return placeholder(<NotRunning info={info} />);
  if (!info.panel) {
    return <EmptyState title="No pages">{info.name} has no panel pages.</EmptyState>;
  }
  if (!state || state.status === 'loading') {
    return placeholder(
      <div className={styles.center}>
        <Spinner label={`Loading ${info.name}`} />
      </div>,
    );
  }
  if (state.status === 'error') {
    return placeholder(
      <EmptyState title={`${info.name} could not be loaded`}>{state.message}</EmptyState>,
    );
  }
  const located = locate(state.panel, path);
  // The plugin's root with no page this role may open (the redirect found none).
  if (!located && path === '') {
    return state.panel.pages.length === 0 ? (
      <EmptyState title="No pages">{info.name} has no panel pages.</EmptyState>
    ) : (
      <EmptyState title="Not allowed">This page is for owners.</EmptyState>
    );
  }
  if (!located) {
    return (
      <EmptyState title="Page not found">
        {info.name} has no page "{path}".
      </EmptyState>
    );
  }
  const { page, tab } = located;
  if (!hasRole(user.role, page.minRole ?? 'owner')) {
    return <EmptyState title="Not allowed">This page is for owners.</EmptyState>;
  }
  return (
    <div className={styles.page}>
      <PageHeader title={page.title} pinKey={pageKey(pluginId, page.path)} settingsOf={info}>
        <div ref={setActions} className={styles.actions} />
      </PageHeader>
      <PageActionsSlot element={actions}>
        {page.tabs && tab ? (
          <PageTabs
            pluginId={pluginId}
            page={page}
            tabs={page.tabs}
            current={tab}
            entry={state.entry}
          />
        ) : page.component ? (
          <PluginBoundary key={state.entry} pluginId={pluginId} label={page.title}>
            <page.component />
          </PluginBoundary>
        ) : null}
      </PageActionsSlot>
    </div>
  );
}

/** A page's tabs: each at its own URL; switching asks first when something is unsaved. */
function PageTabs({
  pluginId,
  page,
  tabs,
  current,
  entry,
}: {
  readonly pluginId: string;
  readonly page: PanelPage;
  readonly tabs: readonly PanelTab[];
  readonly current: PanelTab;
  readonly entry: string;
}) {
  const navigate = useNavigate();
  const { leave } = useLeave();
  return (
    <Tabs
      label={page.title}
      value={current.path}
      onChange={(next) => {
        leave(() => {
          void navigate({
            to: '/p/$pluginId/$',
            params: { pluginId, _splat: `${page.path}/${next}` },
          });
        });
      }}
      tabs={tabs.map((tab) => ({
        value: tab.path,
        label: tab.title,
        content: (
          <PluginBoundary key={entry} pluginId={pluginId} label={tab.title}>
            <tab.component />
          </PluginBoundary>
        ),
      }))}
    />
  );
}
