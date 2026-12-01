import { Link, Outlet, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import {
  ListDetail,
  SelectionList,
  useLeave,
  usePlugins,
  type PluginInfo,
  type SelectionGroup,
} from '@petalbot/ui-sdk';
import { OwnerOnly } from '../app/OwnerOnly.tsx';
import { PageHeader } from '../shell/PageHeader.tsx';
import styles from './settings.module.css';

/** The list's id of General (plugin ids never start with a colon). */
const GENERAL = ':general';

/**
 * Plugins listed in Settings: those with settings or user-settable secrets, platforms (they link
 * to Accounts), and stopped plugins whose definition isn't loaded yet (`hasSettings` unknown).
 */
const listed = (info: PluginInfo): boolean => info.accounts || info.hasSettings !== false;

/** System > Settings: General and every plugin with settings on the left, the form on the right. */
export function SettingsLayout() {
  return (
    <OwnerOnly>
      <div className={styles.page}>
        <PageHeader title="Settings" pinKey="/settings" />
        <SettingsList />
      </div>
    </OwnerOnly>
  );
}

function SettingsList() {
  const plugins = usePlugins();
  const { pluginId } = useParams({ strict: false });
  const navigate = useNavigate();
  const { leave } = useLeave();
  // General is the index route, so on phones it needs its own "opened" state.
  const [generalOpen, setGeneralOpen] = useState(false);
  const groups: SelectionGroup[] = [
    { items: [{ id: GENERAL, label: 'General' }] },
    {
      label: 'Plugins',
      items: [...plugins.values()]
        .filter(listed)
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
        .map((info) => {
          // Platforms only link to Accounts, which works in any state.
          const stopped = !info.accounts && info.state !== 'running';
          return {
            id: info.id,
            label: info.name,
            disabled: stopped,
            ...(stopped ? { hint: 'Start the plugin to change its settings' } : {}),
          };
        }),
    },
  ];
  return (
    <ListDetail
      showDetail={pluginId !== undefined || generalOpen}
      backLabel="Settings"
      onBack={() => {
        leave(() => {
          setGeneralOpen(false);
          void navigate({ to: '/settings' });
        });
      }}
      list={
        <SelectionList
          label="Settings"
          filterLabel="Filter settings"
          groups={groups}
          selected={pluginId ?? GENERAL}
          renderLink={(item, props) =>
            item.id === GENERAL ? (
              <Link
                to="/settings"
                activeOptions={{ exact: true }}
                {...props}
                onClick={() => {
                  setGeneralOpen(true);
                }}
              />
            ) : (
              <Link to="/settings/$pluginId" params={{ pluginId: item.id }} {...props} />
            )
          }
        />
      }
      detail={
        <div className={styles.detail}>
          <Outlet />
        </div>
      }
    />
  );
}
