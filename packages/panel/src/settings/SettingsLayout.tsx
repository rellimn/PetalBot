import { Link, Outlet, useNavigate, useParams, useSearch } from '@tanstack/react-router';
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
 * to Accounts), and stopped plugins whose definition isn't loaded yet (`hasSettings` unknown; the
 * page says when there is nothing to set). Stopped plugins' settings can be changed too.
 */
const stopped = (info: PluginInfo): boolean =>
  info.state !== 'running' && info.state !== 'starting';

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
  // General is the index route, so on phones `?general=true` marks it opened: Back and any other
  // way to /settings show the list again.
  const generalOpen = useSearch({ strict: false }).general === true;
  const groups: SelectionGroup[] = [
    { items: [{ id: GENERAL, label: 'General' }] },
    {
      label: 'Plugins',
      items: [...plugins.values()]
        .filter(listed)
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
        .map((info) => ({
          id: info.id,
          label: info.name,
          // Its settings can still be changed; they apply when it starts. Platforms only link on.
          ...(stopped(info) && !info.accounts ? { hint: 'Stopped' } : {}),
        })),
    },
  ];
  return (
    <ListDetail
      showDetail={pluginId !== undefined || generalOpen}
      backLabel="Settings"
      onBack={() => {
        leave(() => {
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
                search={{ general: true }}
                activeOptions={{ exact: true, includeSearch: false }}
                {...props}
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
