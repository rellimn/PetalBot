import type { ReactNode } from 'react';
import { Table } from '@petalbot/ui-sdk';
import styles from './DiagnosticTable.module.css';

/**
 * Logs and Events: a `Table` of live, time-ordered entries (not sortable; the filters narrow it).
 * Prose and payloads are left-aligned. Below 720 px of width each row stacks: its `data-first`
 * cells share the first line, every other cell gets its own line with its `data-label` before it.
 * The table keeps its semantics, so assistive technology still reads each cell with its column.
 */
export function DiagnosticTable({
  label,
  columns,
  children,
}: {
  readonly label: string;
  readonly columns: readonly string[];
  /** The rows (`tr`), their cells marked `data-label` (and `data-first` for the first line). */
  readonly children: ReactNode;
}) {
  return (
    <div className={styles.wrap} data-stack="">
      <Table label={label}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </Table>
    </div>
  );
}
