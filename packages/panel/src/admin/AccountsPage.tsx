import { Link, useNavigate } from '@tanstack/react-router';
import {
  Button,
  EmptyState,
  LoadFailed,
  Spinner,
  Surface,
  SurfaceSection,
  useConnection,
  usePlugins,
  usePluginsFailed,
  usePluginsLoaded,
  useUser,
  type PluginInfo,
} from '@petalbot/ui-sdk';
import { PluginBoundary } from '../plugins/PluginBoundary.tsx';
import { usePanel } from '../plugins/registry.ts';
import { PageHeader } from '../shell/PageHeader.tsx';
import styles from './admin.module.css';
import { StateMark } from './StateMark.tsx';

/**
 * System > Accounts: every platform plugin's setup (credentials, accounts) in one place. A
 * platform shows here in any state, since the manifest marks it, even when its panel bundle
 * isn't loaded.
 */
export function AccountsPage() {
  const plugins = usePlugins();
  const loaded = usePluginsLoaded();
  const failed = usePluginsFailed();
  const connection = useConnection();
  const owner = useUser().role === 'owner';
  const navigate = useNavigate();
  const platforms = [...plugins.values()]
    .filter((info) => info.accounts)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  let body;
  if (platforms.length === 0 && !loaded && failed) {
    body = (
      <LoadFailed
        what="the plugins"
        onRetry={() => {
          void connection.refreshPlugins();
        }}
      />
    );
  } else if (platforms.length === 0 && !loaded) {
    body = (
      <div className={styles.center}>
        <Spinner label="Loading plugins" />
      </div>
    );
  } else if (platforms.length === 0) {
    body = (
      <EmptyState
        title="No platforms"
        action={
          owner ? (
            <Button
              variant="tertiary"
              onClick={() => {
                void navigate({ to: '/admin/plugins' });
              }}
            >
              Open Plugins
            </Button>
          ) : undefined
        }
      >
        Platform plugins add their accounts here.
      </EmptyState>
    );
  } else {
    body = platforms.map((info) => <Platform key={info.id} info={info} owner={owner} />);
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Accounts" pinKey="/admin/accounts" />
      {body}
    </div>
  );
}

function Platform({ info, owner }: { readonly info: PluginInfo; readonly owner: boolean }) {
  const state = usePanel(info.id);
  if (info.state !== 'running') {
    return (
      <Surface
        title={
          owner ? (
            <Link to="/admin/plugins" className={styles.titleLink}>
              {info.name}
            </Link>
          ) : (
            info.name
          )
        }
        actions={<StateMark info={info} />}
      >
        <SurfaceSection>
          <p className={styles.note}>
            The {info.name} plugin isn't running, so its accounts can't connect.
          </p>
        </SurfaceSection>
      </Surface>
    );
  }
  if (!info.panel || state?.status === 'error') {
    return (
      <Surface title={info.name}>
        <SurfaceSection>
          <p className={styles.note}>
            {state?.status === 'error'
              ? `${info.name} could not be loaded: ${state.message}`
              : `${info.name} has no accounts section.`}
          </p>
        </SurfaceSection>
      </Surface>
    );
  }
  if (!state || state.status === 'loading') {
    return (
      <Surface title={info.name}>
        <SurfaceSection>
          <div className={styles.center}>
            <Spinner label={`Loading ${info.name}`} />
          </div>
        </SurfaceSection>
      </Surface>
    );
  }
  const Accounts = state.panel.accounts;
  return (
    <Surface title={info.name}>
      {Accounts ? (
        <PluginBoundary key={state.entry} pluginId={info.id} label={info.name}>
          <Accounts />
        </PluginBoundary>
      ) : (
        <SurfaceSection>
          <p className={styles.note}>{info.name} has no accounts section.</p>
        </SurfaceSection>
      )}
    </Surface>
  );
}
