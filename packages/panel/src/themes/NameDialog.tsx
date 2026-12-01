import { useRef, useState } from 'react';
import { Button, Dialog, Field, Input } from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import styles from './themes.module.css';

/** Asks for a name; a rejected `onConfirm` shows its reason in the dialog. */
export function NameDialog({
  title,
  confirmLabel,
  initial = '',
  maxLength = 40,
  prefix,
  onConfirm,
  onCancel,
}: {
  readonly title: string;
  readonly confirmLabel: string;
  readonly initial?: string;
  readonly maxLength?: number;
  /** A fixed start of the name shown in the box ("--theme-"), not part of the value. */
  readonly prefix?: string;
  readonly onConfirm: (name: string) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  // Enter twice (or Enter and a click) sends once.
  const sending = useRef(false);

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
      await onConfirm(trimmed);
    } catch (failure) {
      setError(errorText(failure));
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
      <form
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
            maxLength={maxLength}
            {...(prefix === undefined ? {} : { prefix })}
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
