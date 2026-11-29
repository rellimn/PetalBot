import { Link } from '@tanstack/react-router';
import {
  Activity,
  Layers,
  LayoutDashboard,
  Palette,
  Puzzle,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  Variable,
  Workflow,
} from 'lucide-react';
import { ExpandChevron, Tag, usePlugins, useUser } from '@petalbot/ui-sdk';
import { useState } from 'react';
import { useKnownPanels } from '../plugins/registry.ts';
import { buildPluginNav, type NavGroup, type NavLink } from './navigation.ts';
import styles from './Sidebar.module.css';

/** `tagDev`: false inside a group, whose header already carries the tag. */
function NavItem({ item, tagDev = true }: { readonly item: NavLink; readonly tagDev?: boolean }) {
  const Icon = item.icon;
  const content = (
    <>
      {Icon ? <Icon size={16} aria-hidden /> : null}
      {item.label}
      {tagDev && item.devOnly ? <Tag>Dev</Tag> : null}
    </>
  );
  const props = { className: styles.link, 'data-disabled': item.disabled || undefined };
  return item.target.to === '/settings/$pluginId' ? (
    <Link {...props} to="/settings/$pluginId" params={{ pluginId: item.target.params.pluginId }}>
      {content}
    </Link>
  ) : (
    <Link
      {...props}
      to="/p/$pluginId/$"
      params={{ pluginId: item.target.params.pluginId, _splat: item.target.params._splat }}
    >
      {content}
    </Link>
  );
}

function NavGroupView({ group }: { readonly group: NavGroup }) {
  const [open, setOpen] = useState(true);
  return (
    <details
      className={styles.group}
      data-disabled={group.disabled || undefined}
      open
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className={styles.summary}>
        <span className={styles.summaryLabel}>
          {group.label}
          {group.devOnly ? <Tag>Dev</Tag> : null}
        </span>
        <ExpandChevron open={open} />
      </summary>
      {group.items.map((item) => (
        <NavItem key={item.key} item={item} tagDev={false} />
      ))}
    </details>
  );
}

export function Sidebar({ open }: { readonly open: boolean }) {
  const user = useUser();
  const plugins = usePlugins();
  const known = useKnownPanels();
  const entries = buildPluginNav(plugins, known, user.role);
  const owner = user.role === 'owner';
  return (
    <nav aria-label="Main" className={styles.sidebar} data-open={open || undefined}>
      <Link to="/" className={styles.link} activeOptions={{ exact: true }}>
        <LayoutDashboard size={16} aria-hidden />
        Dashboard
      </Link>
      <Link to="/flows" className={styles.link}>
        <Workflow size={16} aria-hidden />
        Flows
      </Link>
      <Link to="/variables" className={styles.link}>
        <Variable size={16} aria-hidden />
        Variables
      </Link>
      {entries.length > 0 ? <p className={styles.section}>Plugins</p> : null}
      {entries.map((entry) =>
        entry.kind === 'link' ? (
          <NavItem key={entry.key} item={entry} />
        ) : (
          <NavGroupView key={entry.id} group={entry} />
        ),
      )}
      <p className={styles.section}>Admin</p>
      {owner ? (
        <>
          <Link to="/admin/plugins" className={styles.link}>
            <Puzzle size={16} aria-hidden />
            Plugins
          </Link>
          <Link to="/admin/overlays" className={styles.link}>
            <Layers size={16} aria-hidden />
            Overlays
          </Link>
        </>
      ) : null}
      <Link to="/admin/themes" className={styles.link}>
        <Palette size={16} aria-hidden />
        Stream themes
      </Link>
      <Link to="/admin/permissions" className={styles.link}>
        <ShieldCheck size={16} aria-hidden />
        Permissions
      </Link>
      {owner ? (
        <>
          <Link to="/admin/logs" className={styles.link}>
            <ScrollText size={16} aria-hidden />
            Logs
          </Link>
          <Link to="/admin/events" className={styles.link}>
            <Activity size={16} aria-hidden />
            Events
          </Link>
          <Link to="/admin/settings" className={styles.link}>
            <SlidersHorizontal size={16} aria-hidden />
            Settings
          </Link>
        </>
      ) : null}
    </nav>
  );
}
