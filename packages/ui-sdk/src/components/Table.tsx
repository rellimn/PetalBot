import type { ReactNode } from 'react';
import { cx } from './icon.ts';
import styles from './Table.module.css';

export interface TableProps {
  /** Names the scrolling region ("Plugins"). */
  readonly label: string;
  /** `thead` and `tbody`. Mark number cells `data-numeric`, row action cells `data-actions` and a rank column `data-gutter`. */
  readonly children: ReactNode;
  readonly className?: string;
}

/** The panel's one table style; a wide table scrolls inside itself, never the page. */
export function Table({ label, children, className }: TableProps) {
  return (
    // A focusable scrolling region, so keyboards can scroll it.
    <div role="region" aria-label={label} tabIndex={0} className={cx(styles.scroll, className)}>
      <table className={styles.table}>{children}</table>
    </div>
  );
}
