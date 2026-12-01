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
  useToast,
} from '@petalbot/ui-sdk';
import { createOverlay, type DeclaredOverlay, type OverlayToken } from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { SchemaForm } from '../settings/SchemaForm.tsx';
import {
  missingErrors,
  numberErrors,
  patchOf,
  setPath,
  settingsFields,
  type FormValues,
} from '../settings/schema.ts';
import settingsStyles from '../settings/settings.module.css';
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
  const [choice, setChoice] = useState(() => (overlays[0] ? keyOf(overlays[0]) : ''));
  const [name, setName] = useState('');
  const [config, setConfig] = useState<FormValues>({});
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  // Enter twice (or Enter and a click) creates once.
  const sending = useRef(false);
  const formId = useId();
  const declared = overlays.find((overlay) => keyOf(overlay) === choice);
  // Only what an instance can't do without; the rest is set in the instance's settings later.
  const fields = settingsFields(declared?.schema ?? null).filter(
    (field) => field.required && !field.hasDefault,
  );

  // Number boxes with text that isn't a number and empty required fields hold Create back;
  // empty ones only say so once Create was tried (a fresh dialog isn't full of errors).
  const [tried, setTried] = useState(false);
  const numbers = numberErrors(fields, config);
  const missing = missingErrors(fields, config);
  const configErrors = new Map([
    ...errors.config,
    ...(tried ? missing : new Map<string, string>()),
    ...numbers,
  ]);

  const create = async (): Promise<void> => {
    setTried(true);
    const trimmed = name.trim();
    // Every problem at once: the name and the fields.
    if (trimmed === '') setErrors({ ...NO_ERRORS, name: 'Give the instance a name.' });
    if (!declared || trimmed === '' || numbers.size > 0 || missing.size > 0) return;
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      onCreated(
        await createOverlay(api, {
          pluginId: declared.pluginId,
          overlay: declared.overlay,
          name: trimmed,
          config: patchOf(fields, config),
        }),
      );
    } catch (error) {
      const mapped = formErrors(error, fields);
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
          <Button
            variant="primary"
            type="submit"
            form={formId}
            loading={busy}
            disabled={numbers.size > 0}
          >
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
              label: `${overlay.pluginId} > ${overlay.overlay}`,
            }))}
            value={choice}
            disabled={busy}
            onChange={(event) => {
              setChoice(event.target.value);
              setConfig({});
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
        {fields.length > 0 ? (
          <fieldset className={settingsStyles.fieldset} disabled={busy}>
            <legend>Configuration</legend>
            <SchemaForm
              fields={fields}
              values={config}
              errors={configErrors}
              disabled={busy}
              onChange={(path, value) => {
                setConfig((current) => setPath(current, path, value));
              }}
            />
          </fieldset>
        ) : null}
      </form>
    </Dialog>
  );
}
