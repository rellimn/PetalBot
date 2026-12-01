import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import { AccountsPage } from '../admin/AccountsPage.tsx';
import { EventsPage } from '../admin/EventsPage.tsx';
import { LogsPage } from '../admin/LogsPage.tsx';
import { PermissionsPage } from '../admin/PermissionsPage.tsx';
import { PluginsPage } from '../admin/PluginsPage.tsx';
import { DashboardPage } from '../dashboard/DashboardPage.tsx';
import { FlowPage } from '../flows/FlowPage.tsx';
import { FlowsPage } from '../flows/FlowsPage.tsx';
import { RunsPage } from '../flows/RunsPage.tsx';
import { OverlaysPage } from '../overlays/OverlaysPage.tsx';
import { ThemesPage } from '../themes/ThemesPage.tsx';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
import { PluginPage } from '../plugins/PluginPage.tsx';
import { GeneralSettings } from '../settings/GeneralSettings.tsx';
import { SettingsLayout } from '../settings/SettingsLayout.tsx';
import { SettingsPage } from '../settings/SettingsPage.tsx';
import { VariablesPage } from '../variables/VariablesPage.tsx';
import { Shell } from '../shell/Shell.tsx';

export const rootRoute = createRootRoute({ component: Shell, notFoundComponent: NotFoundPage });

const pluginPageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/p/$pluginId/$',
  component: PluginPage,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: SettingsLayout,
});

const generalSettingsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/',
  component: GeneralSettings,
  // `?general=true`: General was opened from the list (on phones it replaces the list).
  validateSearch: (search: Record<string, unknown>): { general?: true } =>
    search.general === true || search.general === 'true' ? { general: true } : {},
});

const pluginSettingsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '$pluginId',
  component: SettingsPage,
});

const adminPluginsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/plugins',
  component: PluginsPage,
});

const adminOverlaysRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/overlays',
  component: OverlaysPage,
});

const adminOverlayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/overlays/$instanceId',
  component: OverlaysPage,
});

const adminThemesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/themes',
  component: ThemesPage,
});

const adminLogsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/logs',
  component: LogsPage,
});

const adminEventsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/events',
  component: EventsPage,
});

const adminAccountsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/accounts',
  component: AccountsPage,
});

const adminPermissionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/permissions',
  component: PermissionsPage,
});

// Where the instance settings lived before System > Settings.
const adminSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/settings',
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack's redirect
    throw redirect({ to: '/settings' });
  },
});

const flowsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/flows',
  component: FlowsPage,
});

const flowRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/flows/$flowId',
  component: FlowPage,
  // `?edit=true` opens the flow in edit mode (right after creating it).
  validateSearch: (search: Record<string, unknown>): { edit?: true } =>
    search.edit === true || search.edit === 'true' ? { edit: true } : {},
});

const runsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/flows/$flowId/runs',
  component: RunsPage,
});

const runRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/flows/$flowId/runs/$runId',
  component: RunsPage,
});

const variablesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/variables',
  component: VariablesPage,
});

const dashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: DashboardPage,
});

export const routeTree = rootRoute.addChildren([
  dashboardRoute,
  flowsRoute,
  flowRoute,
  runsRoute,
  runRoute,
  variablesRoute,
  pluginPageRoute,
  settingsRoute.addChildren([generalSettingsRoute, pluginSettingsRoute]),
  adminPluginsRoute,
  adminOverlaysRoute,
  adminOverlayRoute,
  adminThemesRoute,
  adminLogsRoute,
  adminEventsRoute,
  adminPermissionsRoute,
  adminAccountsRoute,
  adminSettingsRoute,
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, ...(history ? { history } : {}) });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
