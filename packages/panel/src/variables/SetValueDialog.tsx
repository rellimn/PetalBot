import { useId, useRef, useState } from 'react';
import type { Variable } from '@petalbot/flows';
import {
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  NumberInput,
  useApi,
  useToast,
} from '@petalbot/ui-sdk';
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
  /** undefined or NaN while the number box doesn't hold a number. */
  const [value, setValue] = useState<number | string | boolean | undefined>(variable.default);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const sending = useRef(false);
  const valueError =
    variable.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))
      ? 'Enter a number'
      : undefined;

  const save = async () => {
    if (sending.current || valueError !== undefined || value === undefined) return;
    if (platform.trim() === '' || userId.trim() === '') {
      setError('Name the platform and the user id.');
      return;
    }
    sending.current = true;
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
      sending.current = false;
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
      description={`vars.${variable.name} for one viewer.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            loading={busy}
            disabled={valueError !== undefined}
          >
            Save
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={flowStyles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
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
            autoFocus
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
          <Field label="Value" {...(valueError === undefined ? {} : { error: valueError })}>
            {variable.type === 'number' ? (
              <NumberInput
                value={typeof value === 'number' ? value : undefined}
                onChange={setValue}
              />
            ) : (
              <Input
                value={typeof value === 'string' ? value : ''}
                onChange={(event) => {
                  setValue(event.target.value);
                }}
              />
            )}
          </Field>
        )}
      </form>
    </Dialog>
  );
}
