import { useState } from 'react';
import type { Variable } from '@petalbot/flows';
import { Button, Checkbox, Dialog, Field, Input, useApi, useToast } from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import { writeVariableValue } from '../flows/api.ts';
import flowStyles from '../flows/flows.module.css';

/** A per-viewer value for a viewer typed in by hand (as the API takes it). */
export function SetValueDialog({
  variable,
  onSaved,
  onClose,
}: {
  readonly variable: Variable;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const [platform, setPlatform] = useState('twitch');
  const [userId, setUserId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [value, setValue] = useState<number | string | boolean>(variable.default);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (platform.trim() === '' || userId.trim() === '') {
      setError('Name the platform and the user id.');
      return;
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      setError('Enter a number.');
      return;
    }
    setBusy(true);
    try {
      await writeVariableValue(api, variable.id, value, {
        platform: platform.trim(),
        userId: userId.trim(),
        ...(displayName.trim() === '' ? {} : { displayName: displayName.trim() }),
      });
      onSaved();
      onClose();
    } catch (caught) {
      toast({ title: 'Saving the value failed', description: errorText(caught), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Set a value"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => {
              void save();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className={flowStyles.form}>
        <p className={flowStyles.muted}>vars.{variable.name} for one viewer.</p>
        <Field label="Platform">
          <Input
            value={platform}
            onChange={(event) => {
              setPlatform(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
        <Field label="User id" {...(error === undefined ? {} : { error })}>
          <Input
            value={userId}
            onChange={(event) => {
              setUserId(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
        <Field label="Display name">
          <Input
            value={displayName}
            onChange={(event) => {
              setDisplayName(event.target.value);
            }}
          />
        </Field>
        {variable.type === 'yesno' ? (
          <Checkbox label="Value" checked={value === true} onCheckedChange={setValue} />
        ) : (
          <Field label="Value">
            <Input
              type={variable.type === 'number' ? 'number' : 'text'}
              value={String(value)}
              onChange={(event) => {
                setValue(
                  variable.type === 'number' ? Number(event.target.value) : event.target.value,
                );
              }}
            />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
