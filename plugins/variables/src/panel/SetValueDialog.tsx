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
  // Numbers are typed as text: the field may be empty or "-" on the way to a number.
  const [typed, setTyped] = useState(String(value));
  const number = Number(typed);
  const invalid = variable.type === 'number' && (typed.trim() === '' || !Number.isFinite(number));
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
              onSave(variable.type === 'number' ? number : value);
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
              value={variable.type === 'number' ? typed : String(value)}
              maxLength={500}
              onChange={(event) => {
                if (variable.type === 'number') setTyped(event.target.value);
                else setValue(event.target.value);
              }}
            />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
