import { Link, useLocation } from '@tanstack/react-router';
import {
  Ellipsis,
  FlaskConical,
  LayoutDashboard,
  MessageSquare,
  Search,
  Server,
  Star,
  Tv,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import {
  ExpandChevron,
  IconButton,
  Input,
  usePlugins,
  useUser,
  type IconComponent,
} from '@petalbot/ui-sdk';
import { usePreferences, useSavePreferences } from '../app/preferences.ts';
import { useKnownPanels } from '../plugins/registry.ts';
import { buildNav, type NavPage, type NavSection } from './navigation.ts';
import { useNarrow } from './narrow.ts';
import styles from './Sidebar.module.css';

const SECTION_ICONS: Readonly<Record<NavSection['id'], IconComponent>> = {
  pinned: Star,
  stream: Tv,
  chat: MessageSquare,
  viewers: Users,
  automation: Zap,
  misc: Ellipsis,
  developer: FlaskConical,
  system: Server,
};

/** The label with the first match of the filter marked; one element, so a flex gap can't split it. */
function Highlighted({ text, query }: { readonly text: string; readonly query: string }) {
  const range = query === '' ? undefined : matchRange(text, query);
  if (range === undefined) return text;
  const [start, end] = range;
  return (
    <span>
      {text.slice(0, start)}
      <mark className={styles.match}>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </span>
  );
}

/**
 * Where `query` (lowercase) first matches in `text`, as offsets into `text` itself: lowercasing
 * may change a character's length ("İ" becomes two), so offsets in the lowercase copy can be off.
 */
function matchRange(text: string, query: string): readonly [number, number] | undefined {
  for (let start = 0; start < text.length; start += 1) {
    if (!text.slice(start).toLowerCase().startsWith(query)) continue;
    for (let end = start + 1; end <= text.length; end += 1) {
      if (text.slice(start, end).toLowerCase().startsWith(query)) return [start, end];
    }
  }
  return undefined;
}

/** `named`: the label carries a match mark, so the name is given whole. */
function PageLink({
  page,
  named,
  onClick,
  children,
}: {
  readonly page: NavPage;
  readonly named: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const props = {
    className: styles.link,
    'aria-label': named ? page.label : undefined,
    'data-disabled': page.disabled || undefined,
    'data-current': page.current || undefined,
    'aria-current': page.current ? ('page' as const) : undefined,
    // The model decides what is current (detail routes included); the router only agrees on
    // exact matches.
    activeOptions: { exact: true },
    onClick,
  };
  const { target } = page;
  return target.to === '/p/$pluginId/$' ? (
    <Link {...props} to="/p/$pluginId/$" params={target.params}>
      {children}
    </Link>
  ) : (
    <Link {...props} to={target.to}>
      {children}
    </Link>
  );
}

function Section({
  section,
  query,
  onToggle,
  onNavigate,
}: {
  readonly section: NavSection;
  readonly query: string;
  readonly onToggle: (section: NavSection) => void;
  readonly onNavigate: () => void;
}) {
  const listId = useId();
  const Icon = SECTION_ICONS[section.id];
  return (
    <div className={styles.section}>
      <button
        type="button"
        className={styles.header}
        aria-expanded={section.open}
        aria-controls={listId}
        aria-label={query === '' ? undefined : section.label}
        onClick={() => {
          onToggle(section);
        }}
      >
        <Icon size={16} aria-hidden />
        <span className={styles.headerLabel}>
          <Highlighted text={section.label} query={query} />
        </span>
        <ExpandChevron open={section.open} />
      </button>
      <ul id={listId} className={styles.pages} hidden={!section.open}>
        {section.pages.map((page) => (
          <li key={page.key}>
            <PageLink page={page} named={query !== ''} onClick={onNavigate}>
              <Highlighted text={page.label} query={query} />
            </PageLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The main navigation: a filter, Dashboard, the user's pins and the core groups. On phones it is
 * a drawer (`open`), inert while closed.
 */
export function Sidebar({
  open,
  onClose,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const user = useUser();
  const plugins = usePlugins();
  const known = useKnownPanels();
  const preferences = usePreferences();
  const savePreferences = useSavePreferences();
  const path = useLocation({ select: (location) => location.pathname });
  const narrow = useNarrow();
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const nav = buildNav({
    plugins,
    known,
    role: user.role,
    pinned: preferences.pinned,
    openGroups: preferences.openGroups,
    path,
    filter,
  });

  // Sections closed by a click although the current page or the filter keeps them open. Only for
  // this page and this filter text: navigating or filtering again starts fresh.
  const [collapsed, setCollapsed] = useState<{
    readonly path: string;
    readonly query: string;
    readonly ids: ReadonlySet<string>;
  }>({ path, query, ids: new Set() });
  const collapsedIds =
    collapsed.path === path && collapsed.query === query ? collapsed.ids : new Set<string>();
  const shown = (section: NavSection): NavSection =>
    collapsedIds.has(section.id) ? { ...section, open: false } : section;

  // Toggles what the header shows. A section the current page or the filter keeps open closes
  // and reopens locally; otherwise the click changes the stored open groups.
  const toggle = (section: NavSection) => {
    const stored = preferences.openGroups;
    // The current page opens its group, never Pinned; the filter opens both.
    const forced =
      query !== '' || (section.id !== 'pinned' && section.pages.some((page) => page.current));
    const ids = new Set(collapsedIds);
    if (section.open) {
      if (forced) {
        ids.add(section.id);
        setCollapsed({ path, query, ids });
      }
      if (stored.includes(section.id)) {
        savePreferences({ ...preferences, openGroups: stored.filter((id) => id !== section.id) });
      }
      return;
    }
    if (forced) {
      ids.delete(section.id);
      setCollapsed({ path, query, ids });
      return;
    }
    savePreferences({ ...preferences, openGroups: [...stored, section.id] });
  };

  const empty = !nav.dashboard && nav.pinned === undefined && nav.groups.length === 0;
  return (
    <nav
      id="sidebar"
      aria-label="Main"
      className={styles.sidebar}
      data-open={open || undefined}
      inert={narrow && !open}
    >
      <div className={styles.filter}>
        <Search size={16} aria-hidden className={styles.filterIcon} />
        <Input
          aria-label="Filter pages"
          placeholder="Filter"
          className={styles.filterInput}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || filter === '') return;
            // Clearing the filter is all this Escape does (it doesn't also close the drawer).
            event.preventDefault();
            setFilter('');
          }}
        />
        {filter === '' ? null : (
          <IconButton
            label="Clear filter"
            icon={X}
            size="sm"
            className={styles.clear}
            onClick={() => {
              setFilter('');
            }}
          />
        )}
      </div>
      {nav.dashboard ? (
        <Link
          to="/"
          className={styles.top}
          activeOptions={{ exact: true }}
          activeProps={{ 'data-current': true }}
          aria-label={query === '' ? undefined : 'Dashboard'}
          onClick={onClose}
        >
          <LayoutDashboard size={16} aria-hidden />
          <Highlighted text="Dashboard" query={query} />
        </Link>
      ) : null}
      {nav.pinned ? (
        <Section section={shown(nav.pinned)} query={query} onToggle={toggle} onNavigate={onClose} />
      ) : null}
      {nav.groups.map((section) => (
        <Section
          key={section.id}
          section={shown(section)}
          query={query}
          onToggle={toggle}
          onNavigate={onClose}
        />
      ))}
      {empty ? <p className={styles.empty}>No matches</p> : null}
    </nav>
  );
}
