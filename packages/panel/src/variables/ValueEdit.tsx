/**
 * A variable's value, read-first: the plain value and a Change button that opens an Edit popover.
 * The popover saves on Save or Enter only, and says when the value moved while it was open.
 */
import { Pencil } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import type { Variable } from '@petalbot/flows';
import {
  EditPopover,
  Field,
  IconButton,
  Input,
  NumberInput,
  SegmentedControl,
  useApi,
} from '@petalbot/ui-sdk';
import { writeVariableValue, type ViewerValue } from '../flows/api.ts';
import { errorText } from '../plugins/actions.tsx';
import { shownValue } from './values.ts';
import styles from './variables.module.css';

type Typed = number | string | boolean | undefined;

/** What the popover starts with: the value as it is when it opens. */
const draftOf = (variable: Variable, value: unknown): Typed => {
  if (variable.type === 'yesno') return value === true;
  if (variable.type === 'number') return typeof value === 'number' ? value : undefined;
  return typeof value === 'string' ? value : shownValue(value);
};

/** The value of a variable, read-first: plain text and an Edit popover. */
export function ValueEdit({
  variable,
  value,
  label,
  viewer,
  onSaved,
}: {
  readonly variable: Variable;
  readonly value: unknown;
  /** "raids" or "Mia's hugs"; the button is "Change <label>". */
  readonly label: string;
  readonly viewer?: ViewerValue;
  readonly onSaved: () => void;
}): ReactElement {
  const api = useApi();
  const [draft, setDraft] = useState<Typed>(() => draftOf(variable, value));

  const invalid = variable.type === 'number' && (typeof draft !== 'number' || Number.isNaN(draft));

  const save = async (): Promise<string | null> => {
    if (draft === undefined) return null;
    try {
      await writeVariableValue(
        api,
        variable.id,
        draft,
        viewer && {
          platform: viewer.platform,
          userId: viewer.userId,
          displayName: viewer.displayName,
        },
      );
      onSaved();
      return null;
    } catch (error) {
      return errorText(error);
    }
  };

  let control: ReactElement;
  if (variable.type === 'yesno') {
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
  } else if (variable.type === 'number') {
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
    <span className={styles.value}>
      <span>{shownValue(value)}</span>
      <EditPopover<unknown>
        label={`Change ${label}`}
        trigger={<IconButton size="sm" variant="ghost" icon={Pencil} label={`Change ${label}`} />}
        watch={{
          value,
          show: shownValue,
          onUse: (next) => {
            setDraft(draftOf(variable, next));
          },
        }}
        onOpen={(opened) => {
          setDraft(draftOf(variable, opened));
        }}
        invalid={invalid}
        failureTitle="Saving the value failed"
        onSubmit={save}
      >
        {control}
      </EditPopover>
    </span>
  );
}
