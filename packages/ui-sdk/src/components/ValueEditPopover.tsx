/**
 * The edit popover of a read-first value (yes/no, number or text): the page shows the value and
 * passes the trigger and how to store it. Numbers get -1/+1 steppers and "Enter a number"; a value
 * that moves while the popover is open shows "Changed to X meanwhile" with "Use X"; Enter saves.
 */
import { useState, type ReactElement } from 'react';
import { EditPopover } from './EditPopover.tsx';
import { Field } from './Field.tsx';
import { Input } from './Input.tsx';
import { NumberInput } from './NumberInput.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';

export type ValueEditType = 'number' | 'text' | 'yesno';

export interface ValueEditPopoverProps {
  readonly type: ValueEditType;
  /** The live value; the popover starts from it on open and watches it while open. */
  readonly value: unknown;
  /** Names the value: the popover is "Change <label>". */
  readonly label: string;
  /** The element that opens it (must accept a ref, like Button or IconButton). */
  readonly trigger: ReactElement;
  /** Stores the value: resolves null when done, otherwise the failure text to show. */
  readonly write: (value: number | string | boolean) => Promise<string | null>;
  /** How a value reads in "Changed to X meanwhile" (default: yes/no, numbers, text). */
  readonly show?: (value: unknown) => string;
  readonly align?: 'start' | 'center' | 'end';
}

type Draft = number | string | boolean | undefined;

const defaultShow = (value: unknown): string =>
  typeof value === 'boolean'
    ? value
      ? 'yes'
      : 'no'
    : typeof value === 'number' || typeof value === 'string'
      ? String(value)
      : '';

/** What the popover starts with: the value as it is when it opens. */
const draftOf = (type: ValueEditType, value: unknown, show: (value: unknown) => string): Draft => {
  if (type === 'yesno') return value === true;
  if (type === 'number') return typeof value === 'number' ? value : undefined;
  return typeof value === 'string' ? value : show(value);
};

export function ValueEditPopover({
  type,
  value,
  label,
  trigger,
  write,
  show = defaultShow,
  align,
}: ValueEditPopoverProps): ReactElement {
  const [draft, setDraft] = useState<Draft>(() => draftOf(type, value, show));

  const invalid = type === 'number' && (typeof draft !== 'number' || Number.isNaN(draft));

  const submit = (): Promise<string | null> =>
    draft === undefined ? Promise.resolve(null) : write(draft);

  let control: ReactElement;
  if (type === 'yesno') {
    control = (
      <SegmentedControl
        label="Value"
        options={[
          { value: 'yes', label: 'yes' },
          { value: 'no', label: 'no' },
        ]}
        value={draft === true ? 'yes' : 'no'}
        onChange={(next) => {
          setDraft(next === 'yes');
        }}
      />
    );
  } else if (type === 'number') {
    control = (
      <Field label="Value" {...(invalid ? { error: 'Enter a number' } : {})}>
        <NumberInput
          steppers
          value={typeof draft === 'number' ? draft : undefined}
          onChange={setDraft}
        />
      </Field>
    );
  } else {
    control = (
      <Field label="Value">
        <Input
          value={typeof draft === 'string' ? draft : ''}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
        />
      </Field>
    );
  }

  return (
    <EditPopover<unknown>
      label={`Change ${label}`}
      trigger={trigger}
      {...(align === undefined ? {} : { align })}
      watch={{
        value,
        show,
        onUse: (next) => {
          setDraft(draftOf(type, next, show));
        },
      }}
      onOpen={(opened) => {
        setDraft(draftOf(type, opened, show));
      }}
      invalid={invalid}
      failureTitle="Saving the value failed"
      onSubmit={submit}
    >
      {control}
    </EditPopover>
  );
}
