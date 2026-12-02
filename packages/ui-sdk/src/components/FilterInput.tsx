import { Close, Search } from '../icons/icons.generated.ts';
import { IconButton } from './IconButton.tsx';
import { Input } from './Input.tsx';
import styles from './FilterInput.module.css';

export interface FilterInputProps {
  /** Label and placeholder, e.g. "Filter flows". */
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** A filter box for a list or table: filters as typed, Escape or the clear button empties it. */
export function FilterInput({ label, value, onChange }: FilterInputProps) {
  return (
    <div className={styles.filter}>
      <Search size={16} aria-hidden className={styles.filterIcon} />
      <Input
        aria-label={label}
        placeholder={label}
        className={styles.filterInput}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onChange('');
        }}
      />
      {value === '' ? null : (
        <IconButton
          label="Clear filter"
          icon={Close}
          size="sm"
          variant="ghost"
          className={styles.clear}
          onClick={() => {
            onChange('');
          }}
        />
      )}
    </div>
  );
}
