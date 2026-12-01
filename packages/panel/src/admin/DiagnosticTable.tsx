import type { ReactNode } from 'react';
import { Table } from '@petalbot/ui-sdk';
import styles from './DiagnosticTable.module.css';

/**
 * Logs and Events: a `Table` of live, time-ordered entries (not sortable; the filters narrow it).
 * Prose and payloads are left-aligned. The short columns have fixed widths and the last one
 * (Message, Payload) takes the rest, so live rows never shift the columns. Below 720 px of width each row stacks: its `data-first`
 * cells share the first line, every other cell gets its own line with its `data-label` before it.
 * The table keeps its semantics, so assistive technology still reads each cell with its column:
 * the `display` changes would drop them in some browsers, so head, rows and cells carry explicit
 * roles (rows: `role="row"`, cells: `role="cell"`).
 */
export function DiagnosticTable({
  label,
  columns,
  children,
}: {
  readonly label: string;
  readonly columns: readonly string[];
  /**
   * The rows (`tr role="row"`), their cells (`td role="cell"`) marked `data-label` (and
   * `data-first` for the first line).
   */
  readonly children: ReactNode;
}) {
  return (
    <div className={styles.wrap} data-stack="">
      <Table label={label}>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column) => (
              <th key={column} scope="col" role="columnheader" data-col={column}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">{children}</tbody>
      </Table>
    </div>
  );
}
