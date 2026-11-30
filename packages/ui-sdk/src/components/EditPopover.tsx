/**
 * A read-first value's edit popover: the page gives the trigger and the fields, the popover owns
 * the shell (Enter submits once, busy lock, failure line, Cancel and the submit button) and says
 * when the watched value moved while it was open ("Changed to X meanwhile").
 */
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { sameValue } from '../same-value.ts';
import { Button } from './Button.tsx';
import { Notification } from './Notification.tsx';
import { Popover } from './Popover.tsx';
import styles from './EditPopover.module.css';

export interface EditPopoverWatch<T> {
  /** The live value; the notice shows when it differs (sameValue) from the value at open. */
  readonly value: T;
  readonly show: (value: T) => string;
  /** When given, the notice offers "Use <X>": calls it and makes X the opened value. */
  readonly onUse?: ((value: T) => void) | undefined;
  /** The Use button's text when "Use <X>" doesn't fit, e.g. "Keep 8" (the draft stays). */
  readonly useLabel?: ((value: T) => string) | undefined;
}

export interface EditPopoverProps<T> {
  /** The popover's accessible name. */
  readonly label: string;
  /** The element that opens it (must accept a ref, like Button or IconButton). */
  readonly trigger: ReactElement;
  readonly align?: 'start' | 'center' | 'end';
  readonly watch?: EditPopoverWatch<T> | undefined;
  /** Called on every open with the value at open (watch.value), to reset the draft. */
  readonly onOpen?: ((opened: T | undefined) => void) | undefined;
  /** Disables the submit button (and Enter). */
  readonly invalid?: boolean;
  /** Default "Save". */
  readonly submitLabel?: string;
  /** The failure line's title, e.g. "Saving the value failed". */
  readonly failureTitle: string;
  /** Resolves null when done (closes) or a failure text (stays open and shows it). */
  readonly onSubmit: (opened: T | undefined) => Promise<string | null>;
  /** The fields. */
  readonly children: ReactNode;
}

export function EditPopover<T>({
  label,
  trigger,
  align = 'start',
  watch,
  onOpen,
  invalid = false,
  submitLabel = 'Save',
  failureTitle,
  onSubmit,
  children,
}: EditPopoverProps<T>): ReactElement {
  const [open, setOpen] = useState(false);
  /** The watched value when the popover opened (or the one taken with "Use"). */
  const [opened, setOpened] = useState<{ readonly value: T } | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const sending = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  const moved =
    open && watch !== undefined && opened !== undefined && !sameValue(watch.value, opened.value);

  const submit = async () => {
    if (invalid || sending.current) return;
    sending.current = true;
    setSaving(true);
    setFailure(null);
    try {
      const problem = await onSubmit(opened?.value);
      if (problem === null) setOpen(false);
      else setFailure(problem);
    } finally {
      sending.current = false;
      setSaving(false);
    }
  };

  return (
    <Popover
      label={label}
      align={align}
      open={open}
      onOpenChange={(next) => {
        // Open while a save runs, so a failure is seen; Cancel/Escape work again after it.
        if (!next && saving) return;
        if (next) {
          setOpened(watch === undefined ? undefined : { value: watch.value });
          setFailure(null);
          onOpen?.(watch?.value);
        }
        setOpen(next);
      }}
      trigger={trigger}
      onOpenAutoFocus={(event) => {
        // Straight into the value: open, type, Enter (not onto a mode switch before it).
        const box = form.current?.querySelector<HTMLElement>(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea',
        );
        if (box === null || box === undefined) return;
        event.preventDefault();
        box.focus();
      }}
    >
      <form
        ref={form}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // React events cross the popover's portal: keep this from submitting an outer form.
          event.stopPropagation();
          void submit();
        }}
      >
        {children}
        {moved ? (
          <p className={styles.moved} role="status">
            Changed to {watch.show(watch.value)} meanwhile
            {watch.onUse === undefined ? null : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  // Takes the new value into the draft (not saved); the notice goes.
                  watch.onUse?.(watch.value);
                  setOpened({ value: watch.value });
                  setFailure(null);
                }}
              >
                {watch.useLabel === undefined
                  ? `Use ${watch.show(watch.value)}`
                  : watch.useLabel(watch.value)}
              </Button>
            )}
          </p>
        ) : null}
        {failure === null ? null : (
          <Notification tone="danger" title={failureTitle}>
            {failure}
          </Notification>
        )}
        <div className={styles.actions}>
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
            {submitLabel}
          </Button>
        </div>
      </form>
    </Popover>
  );
}
