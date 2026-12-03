import { useId, type ComponentProps, type ReactNode } from 'react';
import { ExpandChevron } from './ExpandChevron.tsx';
import { useFieldControl } from './Field.tsx';
import { cx } from './icon.ts';
import styles from './Input.module.css';

export interface InputProps extends Omit<ComponentProps<'input'>, 'prefix'> {
  /** Fixed text before the value, inside the box ("!" for a command name). */
  readonly prefix?: string;
  /** The value's unit after it, inside the box ("s"); also read out with the field. */
  readonly unit?: string;
}

export function Input({ className, prefix, unit, ...rest }: InputProps) {
  const control = useFieldControl();
  const unitId = useId();
  if (prefix === undefined && unit === undefined) {
    return <input {...control} {...rest} className={cx(styles.control, className)} />;
  }
  const describedBy =
    unit === undefined
      ? control['aria-describedby']
      : [control['aria-describedby'], unitId].filter((id) => id !== undefined).join(' ');
  return (
    <span className={cx(styles.control, styles.affixed, className)} data-affixed>
      {prefix !== undefined ? (
        <span className={styles.affix} aria-hidden="true">
          {prefix}
        </span>
      ) : null}
      <input
        {...control}
        {...rest}
        {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
        className={styles.bare}
      />
      {unit !== undefined ? (
        <>
          <span className={styles.affix} aria-hidden="true">
            {unit}
          </span>
          <span id={unitId} className={styles.hidden}>
            {unit}
          </span>
        </>
      ) : null}
    </span>
  );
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
  /** Shown but not choosable; say why in its label. */
  readonly disabled?: boolean;
}

export interface SelectProps extends Omit<ComponentProps<'select'>, 'children'> {
  readonly options: readonly SelectOption[];
}

const optionOf = (option: SelectOption) => (
  <option key={option.value} value={option.value} disabled={option.disabled}>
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

/**
 * A button that looks like a `Select`, for choices picked from a menu of their own (a searchable,
 * grouped list). Its children show the current choice.
 */
export function SelectButton({ className, children, ...rest }: ComponentProps<'button'>) {
  const control = useFieldControl();
  return (
    <button
      type="button"
      {...control}
      {...rest}
      className={cx(styles.control, styles.select, styles.selectButton, className)}
    >
      <span className={styles.selectValue}>{children}</span>
      <ExpandChevron open />
    </button>
  );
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
  /** For a problem shown next to it (e.g. "Make it optional: ..."). */
  readonly 'aria-invalid'?: true;
  readonly 'aria-describedby'?: string;
}

export function Checkbox({
  label,
  checked,
  onCheckedChange,
  disabled = false,
  'aria-invalid': invalid,
  'aria-describedby': describedBy,
}: CheckboxProps) {
  const id = useId();
  return (
    <span className={styles.checkbox}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onChange={(event) => {
          onCheckedChange(event.target.checked);
        }}
      />
      <label htmlFor={id}>{label}</label>
    </span>
  );
}
