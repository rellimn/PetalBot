import { useId, useRef, useState } from 'react';
import { Button, Dialog, Field, Input } from '@petalbot/ui-sdk';
import styles from '../panel.module.css';

/**
 * Asks for a name; `onConfirm` answers an error to show, or undefined when done. A rejected
 * `onConfirm` shows `failureText` with the reason.
 */
export function NameDialog({
  title,
  initial = '',
  confirmLabel = 'Save',
  failureText,
  onConfirm,
  onCancel,
}: {
  readonly title: string;
  readonly initial?: string;
  readonly confirmLabel?: string;
  /** E.g. "Could not rename the component". */
  readonly failureText: string;
  readonly onConfirm: (name: string) => Promise<string | undefined>;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  // Enter twice (or Enter and a click) sends once.
  const sending = useRef(false);
  const formId = useId();

  const confirm = async () => {
    const trimmed = name.trim();
    if (trimmed === '') {
      setError('Give it a name.');
      return;
    }
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      setError(await onConfirm(trimmed));
    } catch (failure) {
      setError(`${failureText}: ${failure instanceof Error ? failure.message : String(failure)}`);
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
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={busy}>
            {confirmLabel}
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
          void confirm();
        }}
      >
        <Field label="Name" {...(error === undefined ? {} : { error })}>
          <Input
            autoFocus
            value={name}
            maxLength={40}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}
