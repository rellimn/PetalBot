import { useState } from 'react';
import type { CoreVariableInfo, CoreVariableValue } from '@petalbot/sdk';
import { Button, Checkbox, Dialog, Field, Input } from '@petalbot/ui-sdk';
import styles from '../panel.module.css';

/** Sets a global variable to a value typed in, as its type wants it. */
export function SetValueDialog({
  variable,
  current,
  busy,
  onSave,
  onClose,
}: {
  readonly variable: CoreVariableInfo;
  readonly current: CoreVariableValue | undefined;
  readonly busy: boolean;
  readonly onSave: (value: CoreVariableValue) => void;
  readonly onClose: () => void;
}) {
  const [value, setValue] = useState<CoreVariableValue>(
    current ?? (variable.type === 'number' ? 0 : variable.type === 'yesno' ? false : ''),
  );
  const invalid = typeof value === 'number' && !Number.isFinite(value);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Set ${variable.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={invalid}
            onClick={() => {
              onSave(value);
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        {variable.type === 'yesno' ? (
          <Checkbox label="Yes" checked={value === true} onCheckedChange={setValue} />
        ) : (
          <Field label="Value" {...(invalid ? { error: 'Enter a number.' } : {})}>
            <Input
              type={variable.type === 'number' ? 'number' : 'text'}
              value={String(value)}
              maxLength={500}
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
