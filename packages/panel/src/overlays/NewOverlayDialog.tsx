/**
 * New overlay instance: the overlay and a name. The instance starts without settings; its page
 * sets them up next to the preview (the URL for OBS is shown once after creating).
 */
import { useId, useRef, useState } from 'react';
import {
  ApiError,
  Banner,
  Button,
  Dialog,
  Field,
  Input,
  Select,
  useApi,
  usePlugins,
  useToast,
} from '@petalbot/ui-sdk';
import { createOverlay, type DeclaredOverlay, type OverlayToken } from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { formErrors, NO_ERRORS, type FormErrors } from './form-errors.ts';
import styles from './overlays.module.css';

const keyOf = (overlay: DeclaredOverlay): string => `${overlay.pluginId}/${overlay.overlay}`;

export function NewOverlayDialog({
  overlays,
  onCancel,
  onCreated,
}: {
  readonly overlays: readonly DeclaredOverlay[];
  readonly onCancel: () => void;
  readonly onCreated: (token: OverlayToken) => void;
}) {
  const api = useApi();
  const toast = useToast();
  const plugins = usePlugins();
  const [choice, setChoice] = useState(() => (overlays[0] ? keyOf(overlays[0]) : ''));
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  // Enter twice (or Enter and a click) creates once.
  const sending = useRef(false);
  const formId = useId();
  const declared = overlays.find((overlay) => keyOf(overlay) === choice);

  const create = async (): Promise<void> => {
    const trimmed = name.trim();
    if (trimmed === '') {
      setErrors({ ...NO_ERRORS, name: 'Give the instance a name.' });
      return;
    }
    if (!declared || sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      onCreated(
        await createOverlay(api, {
          pluginId: declared.pluginId,
          overlay: declared.overlay,
          name: trimmed,
        }),
      );
    } catch (error) {
      const mapped = formErrors(error, []);
      if (mapped) setErrors(mapped);
      else if (!(error instanceof ApiError && error.status === 401)) {
        toast({
          title: 'Creating the instance failed',
          description: errorText(error),
          tone: 'danger',
        });
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="New overlay instance"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={busy}>
            Create
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
        onKeyDown={(event) => {
          // Enter in any one-line box creates (the Create button sits outside the form).
          if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
          event.preventDefault();
          void create();
        }}
      >
        {errors.form === undefined ? null : <Banner tone="danger">{errors.form}</Banner>}
        <Field label="Overlay">
          <Select
            autoFocus
            options={overlays.map((overlay) => ({
              value: keyOf(overlay),
              label: `${plugins.get(overlay.pluginId)?.name ?? overlay.pluginId} > ${overlay.overlay}`,
            }))}
            value={choice}
            disabled={busy}
            onChange={(event) => {
              setChoice(event.target.value);
              setErrors(NO_ERRORS);
            }}
          />
        </Field>
        <Field label="Name" {...(errors.name === undefined ? {} : { error: errors.name })}>
          <Input
            value={name}
            maxLength={40}
            disabled={busy}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}
