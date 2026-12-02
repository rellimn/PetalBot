import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './icon.ts';
import styles from './Table.module.css';

export interface TableProps {
  /** Names the scrolling region ("Plugins"). */
  readonly label: string;
  /** `thead` and `tbody`. Mark number cells `data-numeric`, row action cells `data-actions` and a rank column `data-gutter`. */
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * The panel's one table style; a wide table scrolls inside itself, never the page. While it
 * scrolls, the region is a tab stop so keyboards can scroll it; a table that fits has none.
 */
export function Table({ label, children, className }: TableProps) {
  const region = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const box = region.current;
    if (box === null) return undefined;
    const measure = (): void => {
      setOverflows(box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (table.current !== null) observer.observe(table.current);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div
      ref={region}
      role="region"
      aria-label={label}
      tabIndex={overflows ? 0 : undefined}
      className={cx(styles.scroll, className)}
    >
      <table ref={table} className={styles.table}>
        {children}
      </table>
    </div>
  );
}
