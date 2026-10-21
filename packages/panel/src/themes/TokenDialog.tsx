import { useState } from 'react';
import { Button, Dialog, Field, Input, Select } from '@petalbot/ui-sdk';
import type { OwnToken, TokenKind } from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { KIND_OPTIONS } from './labels.ts';
import styles from './themes.module.css';

/** Adds an own token: every theme gets it with the starting value. */
export function TokenDialog({
  onAdd,
  onCancel,
}: {
  readonly onAdd: (token: OwnToken) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<TokenKind>('color');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (name.trim() === '' || value.trim() === '') {
      setError('Give the token a name and a starting value.');
      return;
    }
    setBusy(true);
    try {
      await onAdd({ name: name.trim(), kind, value: value.trim() });
    } catch (failure) {
      setError(errorText(failure));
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
      title="Add token"
      description="Every theme gets it, with the starting value. The starting value is also the built-in theme's and can't be changed later."
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => {
              void add();
            }}
          >
            Add token
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        {error === undefined ? null : <p className={styles.error}>{error}</p>}
        <Field label="Name" help="Lowercase letters, digits and dashes; used as --theme-<name>.">
          <Input
            value={name}
            maxLength={30}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
        <Field label="Kind">
          <Select
            options={KIND_OPTIONS}
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as TokenKind);
            }}
          />
        </Field>
        <Field label="Starting value">
          <Input
            value={value}
            maxLength={200}
            onChange={(event) => {
              setValue(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
      </div>
    </Dialog>
  );
}
