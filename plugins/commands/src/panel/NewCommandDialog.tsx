/**
 * "New command": a name, then Create (or Enter). Problems show by the field; the dialog stays
 * open with the typed name until the command exists.
 */
import { useId, useRef, useState } from 'react';
import { Button, Dialog, Field, Input, Notification, toast } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import styles from '../panel.module.css';
import { cleanName, nameProblem } from './names.ts';

export function NewCommandDialog({
  onCreated,
  onCancel,
}: {
  readonly onCreated: (id: string) => void;
  readonly onCancel: () => void;
}) {
  const formId = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  // Set synchronously, so a second Enter before the next render sends nothing.
  const sending = useRef(false);
  const create = api.commands.create.useMutation({
    onSuccess: (result) => {
      if (result.ok) {
        toast({ title: `Created !${cleanName(name)}`, tone: 'success' });
        onCreated(result.id);
        return;
      }
      switch (result.error.code) {
        case 'command-name-taken':
          setError(`!${result.error.name} already exists`);
          break;
        case 'too-many-commands':
          setError('You have the maximum of 200 commands');
          break;
        default:
          setFailed(true);
      }
    },
    onError: () => {
      setFailed(true);
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const submit = () => {
    if (sending.current) return;
    const problem = nameProblem(name);
    setError(problem);
    setFailed(false);
    if (problem !== undefined) return;
    sending.current = true;
    create.mutate({ name: cleanName(name), response: { kind: 'text', template: '' } });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="New command"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={create.isPending}>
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
          submit();
        }}
      >
        <Field label="Name" {...(error === undefined ? {} : { error })}>
          <Input
            autoFocus
            prefix="!"
            placeholder="hydrate"
            value={name}
            maxLength={31}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
        {failed ? <Notification tone="danger" title="Could not create the command." /> : null}
      </form>
    </Dialog>
  );
}
