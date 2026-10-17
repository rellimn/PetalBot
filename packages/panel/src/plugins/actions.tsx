import { useEffect, useState, type ReactNode } from 'react';
import {
  ApiError,
  ConfirmDialog,
  useApi,
  useConnection,
  useToast,
  type PluginInfo,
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

/** An enable/disable the user asked for: `on`, while the server still says `from`. */
interface Requested {
  readonly on: boolean;
  readonly from: boolean;
}

/**
 * Enable/disable/reload with toasts, asking first when other plugins are affected.
 *
 * `shownEnabled` flips at once: it shows the requested state until the server's state moves
 * away from the one at the click (the HTTP answer may arrive before the socket's plugin.state),
 * and the server's again when the request fails or the confirmation is cancelled.
 */
export function usePluginActions(): {
  run: (action: PluginAction, id: string, from?: boolean) => Promise<void>;
  busy: string | null;
  shownEnabled: (info: PluginInfo) => boolean;
  dialog: ReactNode;
} {
  const api = useApi();
  const toast = useToast();
  const connection = useConnection();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [requested, setRequested] = useState<ReadonlyMap<string, Requested>>(new Map());

  const forget = (id: string): void => {
    setRequested((current) => {
      if (!current.has(id)) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  };

  // Once the server's state has moved away from the one at the click, it is the truth again,
  // also when someone changes it back later.
  useEffect(
    () =>
      connection.state.subscribe((state) => {
        setRequested((current) => {
          const moved = [...current].filter(
            ([id, request]) => state.plugins.get(id)?.enabled !== request.from,
          );
          if (moved.length === 0) return current;
          const next = new Map(current);
          for (const [id] of moved) next.delete(id);
          return next;
        });
      }),
    [connection],
  );

  const perform = async (
    action: PluginAction,
    id: string,
    confirmed: boolean,
    from: boolean | undefined,
  ): Promise<void> => {
    if (action !== 'reload' && from !== undefined) {
      setRequested((current) => new Map(current).set(id, { on: action === 'enable', from }));
    }
    setBusy(id);
    try {
      if (action === 'enable') await enablePlugin(api, id, confirmed);
      else if (action === 'disable') await disablePlugin(api, id, confirmed);
      else await reloadPlugin(api, id);
      toast({ title: `${DONE[action]} ${id}`, tone: 'success' });
    } catch (error) {
      if (
        action !== 'reload' &&
        error instanceof ApiError &&
        error.code === 'confirmation_required'
      ) {
        setConfirmation({ action, id, plugins: error.plugins });
      } else {
        forget(id);
        toast({
          title: `Could not ${action} ${id}`,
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
        title={`${confirmation.action === 'enable' ? 'Enable' : 'Disable'} ${confirmation.id}?`}
        message={
          confirmation.action === 'enable'
            ? `It needs these plugins, which will be enabled too: ${confirmation.plugins.join(', ')}.`
            : `These plugins depend on it and will be disabled too: ${confirmation.plugins.join(', ')}.`
        }
        confirmLabel={`${confirmation.action === 'enable' ? 'Enable' : 'Disable'} all ${String(
          confirmation.plugins.length + 1,
        )}`}
        tone={confirmation.action === 'disable' ? 'danger' : 'primary'}
        onConfirm={() => {
          setConfirmation(null);
          void perform(confirmation.action, confirmation.id, true, undefined);
        }}
        onCancel={() => {
          setConfirmation(null);
          forget(confirmation.id);
        }}
      />
    );

  return {
    run: (action, id, from) => perform(action, id, false, from),
    busy,
    shownEnabled: (info) => {
      const request = requested.get(info.id);
      return request?.from === info.enabled ? request.on : info.enabled;
    },
    dialog,
  };
}
