import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  ApiError,
  Banner,
  ConfirmDialog,
  Menu,
  useApi,
  usePlugin,
  useToast,
} from '@petalbot/ui-sdk';
import {
  revokeOverlay,
  rotateOverlay,
  type DeclaredOverlay,
  type OverlayInstance,
} from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { overlaysKey } from './keys.ts';
import { OverlayConfiguration } from './OverlayConfiguration.tsx';
import { OverlayPreview } from './OverlayPreview.tsx';
import { OverlayTheme } from './OverlayTheme.tsx';
import styles from './overlays.module.css';

export interface OverlayDetailProps {
  readonly instance: OverlayInstance;
  /** The running plugin's declaration of this overlay; undefined while it is not running. */
  readonly declared: DeclaredOverlay | undefined;
  /** Shows a URL with its token once (after rotating). */
  readonly onUrl: (title: string, url: string) => void;
  /** After the instance was deleted (the page is back on the list). */
  readonly onDeleted?: () => void;
}

const previewUrl = (instance: OverlayInstance): string =>
  `/overlay/${encodeURIComponent(instance.pluginId)}/${encodeURIComponent(instance.overlay)}/${encodeURIComponent(instance.id)}?preview`;

export function OverlayDetail({ instance, declared, onUrl, onDeleted }: OverlayDetailProps) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const plugin = usePlugin(instance.pluginId);
  const pluginRunning = plugin?.state === 'running';
  const pluginName = plugin?.name ?? instance.pluginId;
  const editable = pluginRunning && declared !== undefined;
  const [confirm, setConfirm] = useState<'rotate' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: overlaysKey });
  const fail = (title: string, error: unknown): void => {
    // A 401 shows the session notice instead; the typed input stays.
    if (error instanceof ApiError && error.status === 401) return;
    toast({ title, description: errorText(error), tone: 'danger' });
  };

  const rotate = async (): Promise<void> => {
    setBusy(true);
    try {
      const token = await rotateOverlay(api, instance.id);
      setConfirm(null);
      onUrl(`New URL for ${instance.name}`, token.url);
      void refresh();
    } catch (error) {
      fail('Rotating the token failed', error);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      await revokeOverlay(api, instance.id);
      setConfirm(null);
      toast({ title: `Deleted ${instance.name}`, tone: 'success' });
      // The instance is gone: its unsaved edits have nothing left to save into.
      void navigate({ to: '/admin/overlays', ignoreBlocker: true });
      onDeleted?.();
      void refresh();
    } catch (error) {
      fail('Deleting failed', error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.detail}>
      <header className={styles.instanceHeader}>
        <div className={styles.instanceTitle}>
          <h2>{instance.name}</h2>
          <p className={styles.meta}>
            {pluginName} {'>'} {instance.overlay}
          </p>
        </div>
        <Menu
          label={`${instance.name} actions`}
          items={[
            {
              label: 'Rotate token...',
              onSelect: () => {
                setConfirm('rotate');
              },
            },
            {
              label: 'Delete...',
              tone: 'danger',
              onSelect: () => {
                setConfirm('delete');
              },
            },
          ]}
        />
      </header>
      <OverlayConfiguration instance={instance} declared={declared} />
      <OverlayTheme instance={instance} />
      {editable && !declared.hasBundle ? (
        <Banner tone="warning">
          {pluginName} has no built bundle for this overlay, so it shows nothing. Build the plugin.
        </Banner>
      ) : null}
      {editable ? (
        <OverlayPreview src={previewUrl(instance)} title={`Preview of ${instance.name}`} />
      ) : null}
      <ConfirmDialog
        open={confirm === 'rotate'}
        title={`Rotate the token of ${instance.name}?`}
        message="The current URL stops working at once. Put the new URL into the OBS browser source."
        confirmLabel="Rotate token"
        busy={busy}
        onConfirm={() => {
          void rotate();
        }}
        onCancel={() => {
          setConfirm(null);
        }}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        title={`Delete ${instance.name}?`}
        message="Its URL stops working at once and the instance is deleted. This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        busy={busy}
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => {
          setConfirm(null);
        }}
      />
    </div>
  );
}
