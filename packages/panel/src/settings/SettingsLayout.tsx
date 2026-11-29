import { Link, Outlet, useParams } from '@tanstack/react-router';
import { SelectionList, usePlugins, type SelectionGroup } from '@petalbot/ui-sdk';
import { OwnerOnly } from '../app/OwnerOnly.tsx';
import { PageHeader } from '../shell/PageHeader.tsx';
import styles from './settings.module.css';

/** The list's id of General (plugin ids never start with a colon). */
const GENERAL = ':general';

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
  const groups: SelectionGroup[] = [
    { items: [{ id: GENERAL, label: 'General' }] },
    {
      label: 'Plugins',
      items: [...plugins.values()]
        .filter((info) => info.hasSettings !== false)
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
        .map((info) => ({
          id: info.id,
          label: info.name,
          disabled: info.state !== 'running',
        })),
    },
  ];
  return (
    <div className={styles.layout}>
      <SelectionList
        label="Settings"
        filterLabel="Filter settings"
        groups={groups}
        selected={pluginId ?? GENERAL}
        renderLink={(item, props) =>
          item.id === GENERAL ? (
            <Link to="/settings" activeOptions={{ exact: true }} {...props} />
          ) : (
            <Link to="/settings/$pluginId" params={{ pluginId: item.id }} {...props} />
          )
        }
      />
      <div className={styles.detail}>
        <Outlet />
      </div>
    </div>
  );
}
