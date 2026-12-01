import { Link } from '@tanstack/react-router';
import { Settings, Star } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  IconButton,
  usePlugins,
  usePluginsLoaded,
  useToast,
  useUser,
  type PluginInfo,
} from '@petalbot/ui-sdk';
import { usePreferences, useSavePreferences } from '../app/preferences.ts';
import { useKnownPanels } from '../plugins/registry.ts';
import { PIN_LIMIT, pinResolves, resolvePin } from './navigation.ts';
import styles from './PageHeader.module.css';

/** The star, filled while the page is pinned. */
const PinnedStar = (props: { size?: number | string; 'aria-hidden'?: boolean }) => (
  <Star {...props} fill="currentColor" />
);

function PinButton({ pinKey, label }: { readonly pinKey: string; readonly label: string }) {
  const preferences = usePreferences();
  const savePreferences = useSavePreferences();
  const known = useKnownPanels();
  const plugins = usePlugins();
  const pluginsLoaded = usePluginsLoaded();
  const toast = useToast();
  // A pin of a moved page (a plugin's redirects) counts for the page it now stands for.
  const isThis = (key: string) => resolvePin(key, known) === pinKey;
  const pinned = preferences.pinned.some(isThis);
  return (
    <IconButton
      label={`${pinned ? 'Unpin' : 'Pin'} ${label}`}
      icon={pinned ? PinnedStar : Star}
      aria-pressed={pinned}
      className={styles.pin}
      data-pinned={pinned || undefined}
      onClick={() => {
        // Pins of removed plugins and pages go with this change (only once the plugin list is
        // known, so a slow load never drops a pin) and don't count toward the limit.
        const kept = pluginsLoaded
          ? preferences.pinned.filter((key) => pinResolves(key, plugins, known))
          : preferences.pinned;
        if (!pinned && kept.length >= PIN_LIMIT) {
          toast({ title: `Unpin a page first (${String(PIN_LIMIT)} at most)`, tone: 'warning' });
          return;
        }
        savePreferences({
          ...preferences,
          pinned: pinned ? kept.filter((key) => !isThis(key)) : [...kept, pinKey],
        });
      }}
    />
  );
}

export interface PageHeaderProps {
  readonly title: ReactNode;
  /** The sidebar entry this page is (its key); detail pages have none and get no star. */
  readonly pinKey?: string | undefined;
  /** What the star names ("Pin Commands"); default: the title, when it is text. */
  readonly pinLabel?: string;
  /** A plugin's page: a gear to its settings, for owners, when it has settings. */
  readonly settingsOf?: PluginInfo;
  /** The page's actions, at the end of the header. */
  readonly children?: ReactNode;
}

/** A page's header: its title, the pin star, the settings gear and the page's actions. */
export function PageHeader({ title, pinKey, pinLabel, settingsOf, children }: PageHeaderProps) {
  const user = useUser();
  const label = pinLabel ?? (typeof title === 'string' ? title : '');
  // Platforms are set up on System > Accounts, so their pages have no gear.
  const gear =
    settingsOf && user.role === 'owner' && settingsOf.hasSettings !== false && !settingsOf.accounts;
  return (
    <header className={styles.header}>
      <div className={styles.title}>
        <h1>{title}</h1>
        {pinKey === undefined ? null : <PinButton pinKey={pinKey} label={label} />}
        {gear ? (
          <Link
            to="/settings/$pluginId"
            params={{ pluginId: settingsOf.id }}
            className={styles.gear}
            aria-label={`${settingsOf.name} settings`}
            title={`${settingsOf.name} settings`}
          >
            <Settings size={16} aria-hidden />
          </Link>
        ) : null}
      </div>
      {children === undefined ? null : <div className={styles.actions}>{children}</div>}
    </header>
  );
}
