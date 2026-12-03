import type { Role } from '@petalbot/sdk';
import {
  icons,
  PAGE_GROUPS,
  type IconComponent,
  type PageGroup,
  type PanelDefinition,
  type PluginInfo,
} from '@petalbot/ui-sdk';
import { hasRole } from '../app/roles.ts';

/** A declared group this panel knows, else Miscellaneous (a plugin built for a newer panel). */
const groupOf = (group: PageGroup | undefined): PageGroup =>
  group !== undefined && PAGE_GROUPS.includes(group) ? group : 'misc';

/** A sidebar group: one of the groups pages declare, or Developer (pages of dev-only plugins). */
export type NavGroupId = PageGroup | 'developer';

/** Core pages that can appear in the sidebar. */
export type CorePath =
  | '/flows'
  | '/variables'
  | '/admin/overlays'
  | '/admin/themes'
  | '/admin/plugins'
  | '/admin/permissions'
  | '/admin/accounts'
  | '/admin/logs'
  | '/admin/events'
  | '/settings';

export type NavTarget =
  | { readonly to: CorePath }
  | {
      readonly to: '/p/$pluginId/$';
      readonly params: { readonly pluginId: string; readonly _splat: string };
    };

export interface NavPage {
  /** The page key: its route path (`/flows`, `/p/currency/balances`); what pins store. */
  readonly key: string;
  readonly label: string;
  /** More words the sidebar filter finds the page by (its tab titles). */
  readonly keywords: readonly string[];
  readonly group: NavGroupId;
  /** The plugin is not running (shown greyed out; still clickable). */
  readonly disabled: boolean;
  /** The page shown right now (or one of its detail routes). */
  readonly current: boolean;
  readonly target: NavTarget;
}

export interface NavSection {
  readonly id: NavGroupId | 'pinned';
  readonly label: string;
  readonly open: boolean;
  readonly pages: readonly NavPage[];
}

export interface Nav {
  /** Undefined when no pin resolves to a visible page (or none matches the filter). */
  readonly pinned: NavSection | undefined;
  /** Non-empty groups in sidebar order. */
  readonly groups: readonly NavSection[];
  /** Whether Dashboard shows (false when the filter doesn't match it). */
  readonly dashboard: boolean;
}

export interface NavInput {
  readonly plugins: ReadonlyMap<string, PluginInfo>;
  readonly known: ReadonlyMap<string, PanelDefinition>;
  readonly role: Role;
  readonly pinned: readonly string[];
  readonly openGroups: readonly string[];
  readonly path: string;
  readonly filter: string;
}

export const GROUP_LABELS: Readonly<Record<NavGroupId | 'pinned', string>> = {
  pinned: 'Pinned',
  stream: 'Stream',
  chat: 'Chat',
  viewers: 'Viewers',
  automation: 'Automation',
  misc: 'Miscellaneous',
  developer: 'Developer',
  system: 'System',
};

/** The icons of the sidebar's groups (also on the flow editor's step and trigger menus). */
export const GROUP_ICONS: Readonly<Record<NavGroupId | 'pinned', IconComponent>> = {
  pinned: icons.Star,
  stream: icons.Tv,
  chat: icons.Chat,
  viewers: icons.Group,
  automation: icons.Bolt,
  misc: icons.More,
  developer: icons.Science,
  system: icons.Server,
};

/** Groups in sidebar order: Developer second to last, System last. */
export const GROUP_ORDER: readonly NavGroupId[] = [
  ...PAGE_GROUPS.filter((id) => id !== 'system'),
  'developer',
  'system',
];

interface CorePage {
  readonly path: CorePath;
  readonly label: string;
  readonly group: PageGroup;
  readonly minRole: Role;
}

/** The core's sidebar pages; their path is their key. */
export const CORE_PAGES: readonly CorePage[] = [
  { path: '/flows', label: 'Flows', group: 'automation', minRole: 'mod' },
  { path: '/variables', label: 'Variables', group: 'automation', minRole: 'mod' },
  { path: '/admin/overlays', label: 'Overlays', group: 'stream', minRole: 'owner' },
  { path: '/admin/themes', label: 'Stream themes', group: 'stream', minRole: 'mod' },
  { path: '/admin/plugins', label: 'Plugins', group: 'system', minRole: 'owner' },
  { path: '/admin/permissions', label: 'Permissions', group: 'system', minRole: 'mod' },
  { path: '/admin/accounts', label: 'Accounts', group: 'system', minRole: 'mod' },
  { path: '/admin/logs', label: 'Logs', group: 'system', minRole: 'owner' },
  { path: '/admin/events', label: 'Events', group: 'system', minRole: 'owner' },
  { path: '/settings', label: 'Settings', group: 'system', minRole: 'owner' },
];

/** The key (and route path) of a plugin page. */
export const pageKey = (pluginId: string, path: string): string => `/p/${pluginId}/${path}`;

/** How the panel names a plugin: its id, capitalized. */
export const pluginLabel = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1);

/** Whether `path` is the page `key` or one of its detail routes. */
const isAt = (path: string, key: string): boolean => path === key || path.startsWith(`${key}/`);

const byLabel = (a: { readonly label: string }, b: { readonly label: string }) =>
  a.label.localeCompare(b.label, 'en', { sensitivity: 'base' });

type Unplaced = Omit<NavPage, 'current'>;

/** Every page the role may see: core pages and the pages of loaded plugin panels. */
function visiblePages(input: NavInput): Unplaced[] {
  // Accounts holds every platform's setup, so "twitch" finds it.
  const platforms = [...input.plugins.values()]
    .filter((info) => info.accounts)
    .map((info) => info.name);
  const pages: Unplaced[] = CORE_PAGES.filter((page) => hasRole(input.role, page.minRole)).map(
    (page) => ({
      key: page.path,
      label: page.label,
      keywords: page.path === '/admin/accounts' ? platforms : [],
      group: page.group,
      disabled: false,
      target: { to: page.path },
    }),
  );
  for (const panel of input.known.values()) {
    const info = input.plugins.get(panel.pluginId);
    if (!info) continue;
    for (const page of panel.pages) {
      if (!hasRole(input.role, page.minRole ?? 'owner')) continue;
      pages.push({
        key: pageKey(info.id, page.path),
        label: page.title,
        keywords: page.tabs?.map((tab) => tab.title) ?? [],
        group: info.devOnly ? 'developer' : groupOf(page.group),
        disabled: info.state !== 'running',
        target: { to: '/p/$pluginId/$', params: { pluginId: info.id, _splat: page.path } },
      });
    }
  }
  return pages;
}

/**
 * The page key a stored pin stands for: the key itself, or where a plugin's `redirects` send an
 * old page path (`/p/twitch/accounts` -> `/admin/accounts`, `/p/currency/balances` -> the
 * Currencies page), so pins of moved pages keep showing.
 */
export function resolvePin(key: string, known: ReadonlyMap<string, PanelDefinition>): string {
  const match = /^\/p\/([^/]+)\/(.+)$/.exec(key);
  if (!match) return key;
  const [, pluginId = '', path = ''] = match;
  const panel = known.get(pluginId);
  if (!panel || panel.pages.some((page) => page.path === path)) return key;
  const target = Object.hasOwn(panel.redirects, path) ? panel.redirects[path] : undefined;
  if (target === undefined) return key;
  if (target.startsWith('/')) return target;
  // The longest page path the target starts with (a target may name a tab of a page).
  const page = panel.pages
    .filter((candidate) => target === candidate.path || target.startsWith(`${candidate.path}/`))
    .reduce<string | undefined>(
      (best, candidate) =>
        best === undefined || candidate.path.length > best.length ? candidate.path : best,
      undefined,
    );
  return pageKey(pluginId, page ?? target);
}

/** The server stores at most this many pins. */
export const PIN_LIMIT = 50;

/**
 * Whether a stored pin still stands for a page: a core page, or a page of a plugin that still
 * exists (its page in the known bundle, or any page while its bundle isn't known this session).
 * Pins of removed plugins and pages don't.
 */
export function pinResolves(
  key: string,
  plugins: ReadonlyMap<string, PluginInfo>,
  known: ReadonlyMap<string, PanelDefinition>,
): boolean {
  const resolved = resolvePin(key, known);
  if (CORE_PAGES.some((page) => page.path === resolved)) return true;
  const match = /^\/p\/([^/]+)\/(.+)$/.exec(resolved);
  if (!match) return false;
  const [, pluginId = '', path = ''] = match;
  if (!plugins.has(pluginId)) return false;
  const panel = known.get(pluginId);
  return panel === undefined || panel.pages.some((page) => page.path === path);
}

/**
 * The sidebar: Dashboard, the pinned pages and the core groups, for one role, with the current
 * page marked and the filter applied. Stored open sections and (while filtering) every matching
 * section are open, and so is the current page's group (Pinned keeps its stored state: the group
 * shows the page anyway).
 */
export function buildNav(input: NavInput): Nav {
  const query = input.filter.trim().toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(query);
  const unplaced = visiblePages(input);
  // The longest matching key wins, so `a/b` doesn't also light up `a`.
  const currentKey = unplaced
    .filter((page) => isAt(input.path, page.key))
    .reduce<string | undefined>(
      (best, page) => (best === undefined || page.key.length > best.length ? page.key : best),
      undefined,
    );
  const all = unplaced.map((page): NavPage => ({ ...page, current: page.key === currentKey }));
  const isOpen = (id: string, pages: readonly NavPage[]) =>
    input.openGroups.includes(id) || (query !== '' && pages.length > 0);

  const groups: NavSection[] = [];
  for (const id of GROUP_ORDER) {
    const label = GROUP_LABELS[id];
    const inGroup = all.filter((page) => page.group === id).sort(byLabel);
    const pages =
      query === '' || matches(label)
        ? inGroup
        : inGroup.filter((page) => matches(page.label) || page.keywords.some(matches));
    if (pages.length === 0) continue;
    const open = isOpen(id, pages) || pages.some((page) => page.current);
    groups.push({ id, label, open, pages });
  }

  const byKey = new Map(all.map((page) => [page.key, page]));
  const pinnedLabel = GROUP_LABELS.pinned;
  const pins = [...new Set(input.pinned.map((key) => resolvePin(key, input.known)))]
    .map((key) => byKey.get(key))
    .filter((page): page is NavPage => page !== undefined)
    .filter(
      (page) =>
        query === '' || matches(pinnedLabel) || matches(page.label) || page.keywords.some(matches),
    );
  return {
    pinned:
      pins.length > 0
        ? { id: 'pinned', label: pinnedLabel, open: isOpen('pinned', pins), pages: pins }
        : undefined,
    groups,
    dashboard: query === '' || matches('Dashboard'),
  };
}

export interface Health {
  /** danger: a plugin failed; warning: plugins only degraded (as the Plugins page marks them). */
  readonly tone: 'ok' | 'idle' | 'warning' | 'danger';
  /** Enabled plugins that failed or are degraded. */
  readonly problems: readonly PluginInfo[];
}

export function healthOf(plugins: ReadonlyMap<string, PluginInfo>): Health {
  const all = [...plugins.values()];
  const problems = all
    .filter((info) => info.enabled && (info.state === 'failed' || info.degraded))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (problems.length > 0) {
    const failed = problems.some((info) => info.state === 'failed');
    return { tone: failed ? 'danger' : 'warning', problems };
  }
  return { tone: all.some((info) => info.state === 'running') ? 'ok' : 'idle', problems };
}
