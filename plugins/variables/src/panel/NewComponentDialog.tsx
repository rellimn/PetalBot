/**
 * Asks for a new component's name, checked against the list as typed. Create opens an unsaved
 * draft in the editor; nothing is stored until its first Save.
 */
import { useId, useState } from 'react';
import { Button, Dialog, Field, Input } from '@petalbot/ui-sdk';
import styles from '../panel.module.css';

export const NAME_TAKEN = 'A component with this name exists.';

/** Whether `name` is taken by one of `names` (names compare without case). */
export const nameTaken = (names: readonly string[], name: string): boolean =>
  names.some((existing) => existing.toLowerCase() === name.trim().toLowerCase());

export function NewComponentDialog({
  names,
  onCreate,
  onCancel,
}: {
  /** The names in use. */
  readonly names: readonly string[];
  readonly onCreate: (name: string) => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [tried, setTried] = useState(false);
  const formId = useId();
  const trimmed = name.trim();
  let error: string | undefined;
  if (trimmed === '') error = tried ? 'Give it a name.' : undefined;
  else if (nameTaken(names, trimmed)) error = NAME_TAKEN;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="New component"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId}>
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
          setTried(true);
          if (trimmed === '' || error !== undefined) return;
          onCreate(trimmed);
        }}
      >
        <Field label="Name" {...(error === undefined ? {} : { error })}>
          <Input
            autoFocus
            value={name}
            maxLength={40}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}
