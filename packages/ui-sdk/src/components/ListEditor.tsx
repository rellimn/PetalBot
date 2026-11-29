import { X } from 'lucide-react';
import { useState } from 'react';
import { Button } from './Button.tsx';
import { addEntries } from './entries.ts';
import styles from './Entries.module.css';
import { IconButton } from './IconButton.tsx';
import { Input } from './Input.tsx';

const separator = /\r?\n/;

export interface ListEditorProps {
  readonly values: readonly string[];
  readonly onChange: (values: string[]) => void;
  readonly placeholder?: string;
  /** Default "Add". */
  readonly addLabel?: string;
}

/** Longer values (texts that may contain commas), one row each. */
export function ListEditor({ values, onChange, placeholder, addLabel = 'Add' }: ListEditorProps) {
  const [draft, setDraft] = useState('');
  const add = (raw: string): void => {
    setDraft('');
    const next = addEntries(values, raw, { separator });
    if (next.length !== values.length) onChange(next);
  };
  return (
    <div className={styles.list}>
      {values.length > 0 ? (
        <ul className={styles.rows}>
          {values.map((value) => (
            <li key={value} className={styles.row}>
              <span className={styles.rowText}>{value}</span>
              <IconButton
                label={`Remove ${value}`}
                icon={X}
                size="sm"
                onClick={() => {
                  onChange(values.filter((entry) => entry !== value));
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <div className={styles.adder}>
        <Input
          value={draft}
          placeholder={placeholder}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add(draft);
            }
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData('text');
            if (!separator.test(text)) return;
            event.preventDefault();
            add(`${draft}${text}`);
          }}
        />
        <Button
          onClick={() => {
            add(draft);
          }}
        >
          {addLabel}
        </Button>
      </div>
    </div>
  );
}
