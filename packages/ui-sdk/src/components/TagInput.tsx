import { Close } from '../icons/icons.generated.ts';
import { useRef, useState } from 'react';
import { addEntries } from './entries.ts';
import styles from './Entries.module.css';
import { useFieldControl } from './Field.tsx';
import { IconButton } from './IconButton.tsx';

const separator = /[,\n]/;
/** For single words (choice words, names): a space ends a value too. */
const wordSeparator = /[\s,]/;

export interface TagInputProps {
  readonly values: readonly string[];
  readonly onChange: (values: string[]) => void;
  /** Shown before each value and stripped from typed ones ("!" for command names). */
  readonly prefix?: string;
  readonly placeholder?: string;
  /** Values are single words: a space ends one too. */
  readonly words?: boolean;
  /** Its name and problem outside a `Field` (inside one, the field provides them). */
  readonly 'aria-label'?: string;
  readonly 'aria-invalid'?: true;
  readonly 'aria-describedby'?: string;
  /** Shows the values only: no remove buttons, no input. */
  readonly disabled?: boolean;
}

/** Short values as chips: Enter, a comma or leaving the field adds what was typed. */
export function TagInput({
  values,
  onChange,
  prefix,
  placeholder,
  disabled,
  words,
  'aria-label': label,
  'aria-invalid': invalid,
  'aria-describedby': describedBy,
}: TagInputProps) {
  const control = {
    ...useFieldControl(),
    ...(label === undefined ? {} : { 'aria-label': label }),
    ...(invalid === undefined ? {} : { 'aria-invalid': invalid }),
    ...(describedBy === undefined ? {} : { 'aria-describedby': describedBy }),
  };
  const split = words === true ? wordSeparator : separator;
  const [draft, setDraft] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const options = prefix === undefined ? { separator: split } : { separator: split, prefix };
  const add = (raw: string): void => {
    setDraft('');
    const next = addEntries(values, raw, options);
    if (next.length !== values.length) onChange(next);
  };
  if (disabled === true) {
    return (
      <div id={control.id} className={styles.tags} data-disabled="">
        {values.map((value, index) => (
          <span key={index} className={styles.chip} data-disabled="">
            <span className={styles.chipText}>
              {prefix}
              {value}
            </span>
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className={styles.tags} data-invalid={control['aria-invalid'] ?? undefined}>
      {values.map((value, index) => (
        // Saved data may repeat a value: chips are positions, not values.
        <span key={index} className={styles.chip}>
          <span className={styles.chipText}>
            {prefix}
            {value}
          </span>
          <IconButton
            label={`Remove ${prefix ?? ''}${value}`}
            icon={Close}
            size="sm"
            className={styles.chipRemove}
            onClick={() => {
              onChange(values.filter((_, at) => at !== index));
              // The button disappears; keep keyboard focus in the field.
              field.current?.focus();
            }}
          />
        </span>
      ))}
      <input
        {...control}
        ref={field}
        className={styles.tagField}
        value={draft}
        placeholder={placeholder}
        onChange={(event) => {
          const text = event.target.value;
          if (split.test(text)) add(text);
          else setDraft(text);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            add(draft);
          } else if (event.key === 'Backspace' && draft === '' && values.length > 0) {
            event.preventDefault();
            onChange(values.slice(0, -1));
          }
        }}
        onPaste={(event) => {
          const text = event.clipboardData.getData('text');
          if (!split.test(text)) return;
          event.preventDefault();
          // The paste replaces the selection, like typing would.
          const { selectionStart, selectionEnd } = event.currentTarget;
          const start = selectionStart ?? draft.length;
          add(`${draft.slice(0, start)}${text}${draft.slice(selectionEnd ?? start)}`);
        }}
        onBlur={() => {
          if (draft.trim() !== '') add(draft);
        }}
      />
    </div>
  );
}
