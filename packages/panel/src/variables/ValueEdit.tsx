/**
 * A variable's value, read-first: the plain value and a Change button that opens an Edit popover.
 * The popover saves on Save or Enter only, and says when the value moved while it was open.
 */
import { Pencil } from 'lucide-react';
import { useRef, useState, type ReactElement } from 'react';
import type { Variable } from '@petalbot/flows';
import {
  Button,
  Field,
  IconButton,
  Input,
  Notification,
  NumberInput,
  Popover,
  SegmentedControl,
  sameValue,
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
  const [open, setOpen] = useState(false);
  /** The value when the popover opened. */
  const [opened, setOpened] = useState<unknown>(value);
  const [draft, setDraft] = useState<Typed>(() => draftOf(variable, value));
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const sending = useRef(false);

  const invalid = variable.type === 'number' && (typeof draft !== 'number' || Number.isNaN(draft));
  const moved = open && !sameValue(value, opened);

  const save = async () => {
    if (invalid || draft === undefined || sending.current) return;
    sending.current = true;
    setSaving(true);
    setFailure(null);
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
      setOpen(false);
      onSaved();
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      sending.current = false;
      setSaving(false);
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
      <Popover
        label={`Change ${label}`}
        align="start"
        open={open}
        onOpenChange={(next) => {
          // Open while a save runs, so a failure is seen; Cancel/Escape work again after it.
          if (!next && saving) return;
          if (next) {
            setOpened(value);
            setDraft(draftOf(variable, value));
            setFailure(null);
          }
          setOpen(next);
        }}
        trigger={<IconButton size="sm" variant="ghost" icon={Pencil} label={`Change ${label}`} />}
      >
        <form
          className={styles.popover}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            // React events cross the popover's portal: keep this from submitting an outer form.
            event.stopPropagation();
            void save();
          }}
        >
          {control}
          {moved ? (
            <p className={styles.moved} role="status">
              Changed to {shownValue(value)} meanwhile
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  // Takes the new value into the box (not saved); the notice goes.
                  setDraft(draftOf(variable, value));
                  setOpened(value);
                }}
              >
                Use {shownValue(value)}
              </Button>
            </p>
          ) : null}
          {failure === null ? null : (
            <Notification tone="danger" title="Saving the value failed">
              {failure}
            </Notification>
          )}
          <div className={styles.popoverActions}>
            <Button
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button size="sm" variant="primary" type="submit" loading={saving} disabled={invalid}>
              Save
            </Button>
          </div>
        </form>
      </Popover>
    </span>
  );
}
