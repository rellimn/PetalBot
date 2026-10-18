import { useId, type ComponentProps, type ReactNode } from 'react';
import { useFieldControl } from './Field.tsx';
import { cx } from './icon.ts';
import styles from './Input.module.css';

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  const control = useFieldControl();
  return <input {...control} {...rest} className={cx(styles.control, className)} />;
}

export function Textarea({ className, ...rest }: ComponentProps<'textarea'>) {
  const control = useFieldControl();
  return (
    <textarea {...control} {...rest} className={cx(styles.control, styles.textarea, className)} />
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  /** Options naming the same group are shown together under its label, where the first one is. */
  readonly group?: string;
}

export interface SelectProps extends Omit<ComponentProps<'select'>, 'children'> {
  readonly options: readonly SelectOption[];
}

const optionOf = (option: SelectOption) => (
  <option key={option.value} value={option.value}>
    {option.label}
  </option>
);

/** Ungrouped options in place, grouped ones gathered where their group first appears. */
function groupsOf(
  options: readonly SelectOption[],
): (SelectOption | { readonly group: string; readonly options: SelectOption[] })[] {
  const entries: (SelectOption | { readonly group: string; readonly options: SelectOption[] })[] =
    [];
  const groups = new Map<string, SelectOption[]>();
  for (const option of options) {
    if (option.group === undefined) {
      entries.push(option);
      continue;
    }
    const members = groups.get(option.group);
    if (members) {
      members.push(option);
      continue;
    }
    const created = [option];
    groups.set(option.group, created);
    entries.push({ group: option.group, options: created });
  }
  return entries;
}

export function Select({ options, className, ...rest }: SelectProps) {
  const control = useFieldControl();
  return (
    <select {...control} {...rest} className={cx(styles.control, styles.select, className)}>
      {groupsOf(options).map((entry) =>
        'options' in entry ? (
          <optgroup key={`group:${entry.group}`} label={entry.group}>
            {entry.options.map(optionOf)}
          </optgroup>
        ) : (
          optionOf(entry)
        ),
      )}
    </select>
  );
}

export interface CheckboxProps {
  readonly label: ReactNode;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
}

export function Checkbox({ label, checked, onCheckedChange, disabled = false }: CheckboxProps) {
  const id = useId();
  return (
    <span className={styles.checkbox}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onCheckedChange(event.target.checked);
        }}
      />
      <label htmlFor={id}>{label}</label>
    </span>
  );
}
