import type { ReactNode } from 'react';
import { pillLabel, pillNotes } from '../values/pill-label.ts';
import { textRanges } from '../values/pill-text.ts';
import type { ValueGroup } from '../values/values.ts';
import { cx } from './icon.ts';
import styles from './PillField.module.css';

export interface PillTextProps {
  /** The stored template. */
  readonly text: string;
  readonly groups: readonly ValueGroup[];
  /** How a value the groups don't offer reads (ids -> names). Default: as is. */
  readonly display?: (expr: string) => string;
  readonly className?: string;
}

/**
 * A stored template shown read-only, its values as pills: for summaries and "Default:" lines,
 * where a `PillField` would be too much.
 */
export function PillText({ text, groups, display, className }: PillTextProps) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const range of textRanges(text)) {
    if (range.from > at) parts.push(text.slice(at, range.from));
    if (range.kind === 'brace') {
      parts.push(text.charAt(range.from));
    } else {
      const label = pillLabel(range.source, groups, display);
      parts.push(
        <span
          key={range.from}
          className={styles.pill}
          data-danger={label.valid ? undefined : ''}
          title={`{${range.source}}`}
        >
          {label.crumbs.map((crumb, index) => (
            <span key={index}>
              {index > 0 ? <span className={styles.sep}> &gt; </span> : null}
              {crumb}
            </span>
          ))}
          {pillNotes(label) === undefined ? null : (
            <span className={styles.note}> {pillNotes(label)}</span>
          )}
        </span>,
      );
    }
    at = range.to;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <span className={cx(styles.pillText, className)}>{parts}</span>;
}
