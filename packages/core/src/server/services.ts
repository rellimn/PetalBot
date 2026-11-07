import { DevReloader } from '../dev-reloader.ts';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { AnyPluginDefinition, Logger } from '@petalbot/sdk';
import { createCorePlugin } from '../flows/core-plugin.ts';
import { PluginUses } from '../flows/plugin-uses.ts';
import { CoreSettings, migrateModsMayEdit } from '../flows/core-settings.ts';
import { FlowEngine } from '../flows/engine.ts';
import { FlowStore } from '../flows/flow-store.ts';
import { RunStore } from '../flows/run-store.ts';
import { VariableStore } from '../flows/variable-store.ts';
import { Kernel } from '../kernel.ts';
import { LogRing } from '../log-ring.ts';
import type { DiscoveredPlugin } from '../loader/discovery.ts';
import { PluginManager } from '../plugin-manager.ts';
import { openDatabase, type Sqlite } from '../storage/database.ts';
import { createStorage } from '../storage/storage.ts';
import { createApp, type AppEnv } from './app.ts';
import { OidcClient } from './auth/oidc.ts';
import { PendingLogins } from './auth/pending-logins.ts';
import { SessionStore } from './auth/session-store.ts';
import type { ResolvedConfig } from './config.ts';
import { EventLog } from './event-log.ts';
import { ClientGateway } from './gateway/gateway.ts';
import { CLOSE } from './gateway/protocol.ts';
import { OverlayInstanceStore } from './overlays/instance-store.ts';
import { ThemeStore } from './themes/theme-store.ts';
import { UserStore } from './users/user-store.ts';

export interface ServicesOptions {
  readonly config: ResolvedConfig;
  readonly logger: Logger;
  /** Replaces importing plugin server entries (tests). */
  readonly load?: (plugin: DiscoveredPlugin) => Promise<AnyPluginDefinition>;
  /** Allow an http:// OIDC issuer (tests). */
  readonly allowInsecureOidc?: boolean;
  readonly now?: () => number;
  /** The ring the logger's sink writes to. Default: an empty ring. */
  readonly logs?: LogRing;
  /** Enable plugins seen for the first time. Default: `config.dev`. */
  readonly startNewPlugins?: boolean;
}

/** The flow engine and its stores. */
export interface FlowServices {
  readonly engine: FlowEngine;
  readonly flows: FlowStore;
  readonly variables: VariableStore;
  readonly runs: RunStore;
  readonly settings: CoreSettings;
  /** Variables plugins report they use (command replies). */
  readonly pluginUses: PluginUses;
}

export interface Services {
  readonly config: ResolvedConfig;
  readonly logger: Logger;
  readonly sqlite: Sqlite;
  readonly kernel: Kernel;
  readonly manager: PluginManager;
  readonly sessions: SessionStore;
  readonly overlays: OverlayInstanceStore;
  readonly themes: ThemeStore;
  readonly users: UserStore;
  readonly eventLog: EventLog;
  readonly logs: LogRing;
  readonly gateway: ClientGateway;
  readonly flows: FlowServices;
  readonly oidc: OidcClient | undefined;
  readonly app: OpenAPIHono<AppEnv>;
  /** Set with `dev: true`; startPetalBot starts it. */
  readonly devReloader: DevReloader | undefined;
  /** Stops all plugins, detaches every listener and closes the database. Idempotent. */
  close(): Promise<void>;
}

/** Wires storage, kernel, plugins, stores, gateway and HTTP app. Starts nothing. */
export function createServices(options: ServicesOptions): Services {
  const { config, logger } = options;
  const clock = options.now ? { now: options.now } : {};
  const sqlite = openDatabase(config.database);
  const storage = createStorage(sqlite, config.secretKey);
  const kernel = new Kernel({
    logger,
    storage,
    publicUrl: config.publicUrl,
  });
  const manager = new PluginManager({
    kernel,
    sqlite,
    roots: config.pluginDirs,
    logger,
    startNewPlugins: options.startNewPlugins ?? config.dev,
    devOnlyPlugins: config.devOnlyPlugins,
    ...(options.load ? { load: options.load } : {}),
  });
  const devReloader = config.dev
    ? new DevReloader({ manager, logger, roots: config.pluginDirs })
    : undefined;
  const sessions = new SessionStore(sqlite, clock);
  const overlays = new OverlayInstanceStore(sqlite, clock);
  const users = new UserStore(sqlite, clock);
  const eventLog = new EventLog(sqlite, {
    capacity: config.eventLog.capacity,
    perName: config.eventLog.perName,
  });
  const logs = options.logs ?? new LogRing();
  const flowStore = new FlowStore(sqlite, clock, logger);
  const variables = new VariableStore(sqlite, logger);
  const runs = new RunStore(sqlite, clock);
  const settings = new CoreSettings(sqlite);
  migrateModsMayEdit(settings, storage.permissions);
  const flows: FlowServices = {
    engine: new FlowEngine({
      kernel,
      manager,
      flows: flowStore,
      variables,
      runs,
      logger,
      ...clock,
      timeZone: () => settings.timeZone(),
    }),
    flows: flowStore,
    variables,
    runs,
    settings,
    pluginUses: new PluginUses(),
  };
  const themes = new ThemeStore(sqlite, flows.settings);
  manager.addBuiltin(
    createCorePlugin({
      flows: flowStore,
      variables,
      engine: flows.engine,
      settings: flows.settings,
      overlays,
      themes,
      permissions: kernel.permissions,
      pluginUses: flows.pluginUses,
      call: (name, input, callOptions) => kernel.callAsCore(name, input, callOptions),
    }),
    // Its only flow step is "Switch stream theme"; "Stream" is the stream plugin's name.
    { name: 'Stream themes' },
  );
  const gateway = new ClientGateway({
    kernel,
    plugins: manager,
    overlays,
    themes,
    logger,
    logs,
    flows: flows.engine,
  });
  const oidc = createOidc(config, options.allowInsecureOidc === true);
  const disposers = [
    manager.onChange((info) => {
      if (info.state !== 'running' && info.state !== 'starting') flows.pluginUses.forget(info.id);
    }),
    kernel.tap((event) => {
      eventLog.record(event);
    }),
    sessions.onRevoke((id) => {
      gateway.closeWhere(
        (identity) => identity.sessionId === id,
        CLOSE.sessionEnded,
        'Session ended',
      );
    }),
    overlays.onRevoke((id, reason) => {
      gateway.closeWhere(
        (identity) =>
          identity.kind === 'overlay' &&
          identity.instanceId === id &&
          // Previews run on the owner's session, not on the token: rotating keeps them open.
          (reason === 'revoked' || identity.sessionId === undefined),
        CLOSE.overlayRevoked,
        reason === 'revoked' ? 'Overlay revoked' : 'Overlay token rotated',
      );
      if (reason === 'revoked') themes.forgetInstance(id);
    }),
  ];
  const app = createApp({
    config,
    logger,
    kernel,
    manager,
    sessions,
    overlays,
    themes,
    users,
    eventLog,
    logs,
    flows,
    pendingLogins: new PendingLogins(clock),
    oidc,
  });

  let closing: Promise<void> | undefined;
  const close = async (): Promise<void> => {
    devReloader?.stop();
    await flows.engine.stop();
    await manager.stopAll();
    manager.dispose();
    gateway.dispose();
    for (const dispose of disposers) dispose();
    sqlite.close();
  };
  return {
    config,
    logger,
    sqlite,
    kernel,
    manager,
    sessions,
    overlays,
    themes,
    users,
    eventLog,
    logs,
    gateway,
    flows,
    oidc,
    app,
    devReloader,
    close: () => (closing ??= close()),
  };
}

function createOidc(config: ResolvedConfig, allowInsecure: boolean): OidcClient | undefined {
  if (!config.oidc || config.devAuth !== undefined) return undefined;
  if (config.oidcClientSecret === undefined)
    throw new Error('PETALBOT_OIDC_CLIENT_SECRET is not set');
  return new OidcClient({
    issuer: config.oidc.issuer,
    clientId: config.oidc.clientId,
    clientSecret: config.oidcClientSecret,
    tokenEndpointAuthMethod: config.oidc.tokenEndpointAuthMethod,
    scopes: config.oidc.scopes,
    redirectUri: new URL('/auth/callback', config.publicUrl).href,
    allowInsecureRequests: allowInsecure,
  });
}
