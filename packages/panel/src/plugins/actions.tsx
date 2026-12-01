import { useState, type ReactNode } from 'react';
import {
  ApiError,
  ConfirmDialog,
  createStore,
  useApi,
  useConnection,
  usePlugins,
  useStore,
  useToast,
  type PetalConnection,
  type PluginInfo,
  type Store,
} from '@petalbot/ui-sdk';
import { disablePlugin, enablePlugin, reloadPlugin } from '../app/endpoints.ts';

export type PluginAction = 'enable' | 'disable' | 'reload';

interface Confirmation {
  readonly action: 'enable' | 'disable';
  readonly id: string;
  readonly plugins: readonly string[];
}

const DONE: Readonly<Record<PluginAction, string>> = {
  enable: 'Enabled',
  disable: 'Disabled',
  reload: 'Reloaded',
};

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The enable/disable the user asked for last: `on`, with `inFlight` requests still unanswered.
 * `seen`: the server's state has since changed to `on`.
 */
interface Requested {
  readonly on: boolean;
  readonly inFlight: number;
  readonly seen: boolean;
}

interface Requests {
  readonly byId: ReadonlyMap<string, Requested>;
  readonly confirmation: Confirmation | null;
}

/**
 * Per connection, so a request outlives the page that made it (leaving and reopening Plugins).
 * Watches the server's plugin states for as long as the connection lives.
 */
const requestStores = new WeakMap<PetalConnection, Store<Requests>>();

function requestsOf(connection: PetalConnection): Store<Requests> {
  const existing = requestStores.get(connection);
  if (existing) return existing;
  const created = createStore<Requests>({ byId: new Map(), confirmation: null });
  connection.state.subscribe((state, previous) => {
    const changed = [...created.get().byId].filter(([id, request]) => {
      const enabled = state.plugins.get(id)?.enabled;
      return enabled === request.on && enabled !== previous.plugins.get(id)?.enabled;
    });
    for (const [id] of changed) {
      update(created, connection, id, (request) => request && { ...request, seen: true });
    }
  });
  requestStores.set(connection, created);
  return created;
}

/**
 * Changes one request (`undefined` drops it), then drops it once it is settled: every request
 * answered and the server at `on` (seen changing, or already there at the last answer).
 */
function update(
  store: Store<Requests>,
  connection: PetalConnection,
  id: string,
  change: (request: Requested | undefined) => Requested | undefined,
): void {
  const byId = new Map(store.get().byId);
  const next = change(byId.get(id));
  const settled =
    next?.inFlight === 0 &&
    (next.seen || connection.state.get().plugins.get(id)?.enabled === next.on);
  if (next === undefined || settled) byId.delete(id);
  else byId.set(id, next);
  store.set({ byId });
}

/**
 * Enable/disable/reload with toasts, asking first when other plugins are affected.
 *
 * `shownEnabled` flips at once: it shows the last requested state until every request for the
 * plugin is answered and the server's state has reached it (the HTTP answer may arrive before
 * the socket's plugin.state, and two fast toggles make the server start and then stop), and the
 * server's again when a request fails or the confirmation is cancelled.
 */
export function usePluginActions(): {
  run: (action: PluginAction, id: string) => Promise<void>;
  busy: string | null;
  shownEnabled: (info: PluginInfo) => boolean;
  dialog: ReactNode;
} {
  const api = useApi();
  const toast = useToast();
  const connection = useConnection();
  const store = requestsOf(connection);
  const requested = useStore(store, (state) => state.byId);
  const confirmation = useStore(store, (state) => state.confirmation);
  const [busy, setBusy] = useState<string | null>(null);
  const plugins = usePlugins();
  const nameOf = (id: string) => plugins.get(id)?.name ?? id;

  const change = (id: string, edit: (request: Requested | undefined) => Requested | undefined) => {
    update(store, connection, id, edit);
  };
  const setConfirmation = (next: Confirmation | null): void => {
    store.set({ confirmation: next });
  };

  const perform = async (action: PluginAction, id: string, confirmed: boolean): Promise<void> => {
    const toggle = action !== 'reload';
    if (toggle) {
      change(id, (request) => ({
        on: action === 'enable',
        inFlight: (request?.inFlight ?? 0) + 1,
        seen: false,
      }));
    }
    setBusy(id);
    try {
      if (action === 'enable') await enablePlugin(api, id, confirmed);
      else if (action === 'disable') await disablePlugin(api, id, confirmed);
      else await reloadPlugin(api, id);
      if (toggle)
        change(id, (request) => request && { ...request, inFlight: request.inFlight - 1 });
      toast({ title: `${DONE[action]} ${nameOf(id)}`, tone: 'success' });
    } catch (error) {
      if (
        action !== 'reload' &&
        error instanceof ApiError &&
        error.code === 'confirmation_required'
      ) {
        // Kept while the dialog asks; Cancel drops it, confirming sends the request again.
        change(id, (request) => request && { ...request, inFlight: request.inFlight - 1 });
        setConfirmation({ action, id, plugins: error.plugins });
      } else {
        change(id, () => undefined);
        toast({
          title: `Could not ${action} ${nameOf(id)}`,
          description: errorText(error),
          tone: 'danger',
        });
      }
    } finally {
      setBusy(null);
    }
  };

  const dialog =
    confirmation === null ? null : (
      <ConfirmDialog
        open
        title={`${confirmation.action === 'enable' ? 'Enable' : 'Disable'} ${nameOf(confirmation.id)}?`}
        message={
          confirmation.action === 'enable'
            ? `It needs these plugins, which will be enabled too: ${confirmation.plugins.map(nameOf).join(', ')}.`
            : `These plugins depend on it and will be disabled too: ${confirmation.plugins.map(nameOf).join(', ')}.`
        }
        confirmLabel={`${confirmation.action === 'enable' ? 'Enable' : 'Disable'} all ${String(
          confirmation.plugins.length + 1,
        )}`}
        tone={confirmation.action === 'disable' ? 'danger' : 'primary'}
        onConfirm={() => {
          setConfirmation(null);
          void perform(confirmation.action, confirmation.id, true);
        }}
        onCancel={() => {
          setConfirmation(null);
          change(confirmation.id, () => undefined);
        }}
      />
    );

  return {
    run: (action, id) => perform(action, id, false),
    busy,
    shownEnabled: (info) => requested.get(info.id)?.on ?? info.enabled,
    dialog,
  };
}
