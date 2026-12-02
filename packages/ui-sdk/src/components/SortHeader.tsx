import { ArrowDown, ArrowUp } from '../icons/icons.generated.ts';
import type { SortState } from '../sort.ts';
import { cx } from './icon.ts';
import styles from './SortHeader.module.css';

export interface SortHeaderProps<K extends string> {
  /** The column's name; also the button's accessible name. */
  readonly label: string;
  readonly sortKey: K;
  readonly sort: SortState<K>;
  readonly onSort: (key: K) => void;
  /** A number column: right-aligned like its cells. */
  readonly numeric?: boolean;
  readonly className?: string | undefined;
}

/**
 * A sortable column header (`th`) for `Table`: a button with the label and, on the active column,
 * an arrow for the direction (`aria-sort` on the `th`). Pair it with `useSort`.
 */
export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  numeric,
  className,
}: SortHeaderProps<K>) {
  const active = sort.key === sortKey;
  const Arrow = sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      data-numeric={numeric ? '' : undefined}
      className={className}
    >
      <button
        type="button"
        className={cx(styles.button, numeric && styles.numeric)}
        onClick={() => {
          onSort(sortKey);
        }}
      >
        {label}
        {/* The arrow's space is kept on every column, so sorting never shifts the headers. */}
        <span className={styles.arrow} aria-hidden>
          {active && <Arrow size={14} aria-hidden />}
        </span>
      </button>
    </th>
  );
}
