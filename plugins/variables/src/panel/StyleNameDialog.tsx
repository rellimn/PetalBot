import { useState } from 'react';
import { Button, Dialog, Field, Input } from '@petalbot/ui-sdk';
import styles from '../panel.module.css';

/**
 * Asks for a style name; `onConfirm` answers an error to show, or undefined when done. A rejected
 * `onConfirm` shows `failureText` with the reason.
 */
export function StyleNameDialog({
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
  /** E.g. "Could not save the style". */
  readonly failureText: string;
  readonly onConfirm: (name: string) => Promise<string | undefined>;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    const trimmed = name.trim();
    if (trimmed === '') {
      setError('Give the style a name.');
      return;
    }
    setBusy(true);
    try {
      setError(await onConfirm(trimmed));
    } catch (failure) {
      setError(`${failureText}: ${failure instanceof Error ? failure.message : String(failure)}`);
    } finally {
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
          <Button
            variant="primary"
            loading={busy}
            onClick={() => {
              void confirm();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        <Field label="Name" {...(error === undefined ? {} : { error })}>
          <Input
            value={name}
            maxLength={40}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
      </div>
    </Dialog>
  );
}
