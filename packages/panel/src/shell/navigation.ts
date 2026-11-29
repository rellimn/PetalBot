import { Settings } from 'lucide-react';
import type { Role } from '@petalbot/sdk';
import {
  PAGE_GROUPS,
  type IconComponent,
  type PageGroup,
  type PanelDefinition,
  type PluginInfo,
} from '@petalbot/ui-sdk';
import { hasRole } from '../app/roles.ts';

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

/** Groups in sidebar order: Developer second to last, System last. */
const GROUP_ORDER: readonly NavGroupId[] = [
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
  const pages: Unplaced[] = CORE_PAGES.filter((page) => hasRole(input.role, page.minRole)).map(
    (page) => ({
      key: page.path,
      label: page.label,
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
        group: info.devOnly ? 'developer' : (page.group ?? 'misc'),
        disabled: info.state !== 'running',
        target: { to: '/p/$pluginId/$', params: { pluginId: info.id, _splat: page.path } },
      });
    }
  }
  return pages;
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
      query === '' || matches(label) ? inGroup : inGroup.filter((page) => matches(page.label));
    if (pages.length === 0) continue;
    const open = isOpen(id, pages) || pages.some((page) => page.current);
    groups.push({ id, label, open, pages });
  }

  const byKey = new Map(all.map((page) => [page.key, page]));
  const pinnedLabel = GROUP_LABELS.pinned;
  const pins = input.pinned
    .map((key) => byKey.get(key))
    .filter((page): page is NavPage => page !== undefined)
    .filter((page) => query === '' || matches(pinnedLabel) || matches(page.label));
  return {
    pinned:
      pins.length > 0
        ? { id: 'pinned', label: pinnedLabel, open: isOpen('pinned', pins), pages: pins }
        : undefined,
    groups,
    dashboard: query === '' || matches('Dashboard'),
  };
}

// The plugin-grouped sidebar until the new sidebar replaces it.
type LegacyNavTarget =
  | {
      readonly to: '/p/$pluginId/$';
      readonly params: { readonly pluginId: string; readonly _splat: string };
    }
  | { readonly to: '/settings/$pluginId'; readonly params: { readonly pluginId: string } };

export interface NavLink {
  readonly kind: 'link';
  readonly key: string;
  readonly label: string;
  readonly icon?: IconComponent;
  /** The plugin is not running (shown greyed out; still clickable). */
  readonly disabled: boolean;
  /** The plugin only loads in development (shown with a "Dev" tag). */
  readonly devOnly: boolean;
  readonly target: LegacyNavTarget;
}

export interface NavGroup {
  readonly kind: 'group';
  readonly id: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly devOnly: boolean;
  readonly items: readonly NavLink[];
}

export type NavEntry = NavLink | NavGroup;

/**
 * One group per plugin: its pages the role may see, plus "Settings" for owners (unless the plugin
 * is known to have none). One visible page and no settings: a single link instead of a group.
 */
export function buildPluginNav(
  plugins: ReadonlyMap<string, PluginInfo>,
  known: ReadonlyMap<string, PanelDefinition>,
  role: Role,
): NavEntry[] {
  const entries: NavEntry[] = [];
  for (const info of [...plugins.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const disabled = info.state !== 'running';
    const pages = (known.get(info.id)?.pages ?? []).filter((page) =>
      hasRole(role, page.minRole ?? 'owner'),
    );
    const links: NavLink[] = pages.map((page) => ({
      kind: 'link',
      key: `${info.id}/${page.path}`,
      label: page.title,
      ...(page.icon ? { icon: page.icon } : {}),
      disabled,
      devOnly: info.devOnly,
      target: { to: '/p/$pluginId/$', params: { pluginId: info.id, _splat: page.path } },
    }));
    const settings = role === 'owner' && info.hasSettings !== false;
    if (settings) {
      links.push({
        kind: 'link',
        key: `${info.id}/settings`,
        label: 'Settings',
        icon: Settings,
        disabled,
        devOnly: info.devOnly,
        target: { to: '/settings/$pluginId', params: { pluginId: info.id } },
      });
    }
    const [only] = links;
    if (links.length === 0) continue;
    if (links.length === 1 && only !== undefined && !settings) entries.push(only);
    else
      entries.push({
        kind: 'group',
        id: info.id,
        label: info.name,
        disabled,
        devOnly: info.devOnly,
        items: links,
      });
  }
  // In the order people read them: by what each entry shows (a plugin name or a page title).
  return entries.sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
}

export interface Health {
  readonly tone: 'ok' | 'idle' | 'danger';
  /** Enabled plugins that failed or are degraded. */
  readonly problems: readonly PluginInfo[];
}

export function healthOf(plugins: ReadonlyMap<string, PluginInfo>): Health {
  const all = [...plugins.values()];
  const problems = all
    .filter((info) => info.enabled && (info.state === 'failed' || info.degraded))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (problems.length > 0) return { tone: 'danger', problems };
  return { tone: all.some((info) => info.state === 'running') ? 'ok' : 'idle', problems };
}
