import { useState, type ReactNode } from 'react';
import { ExpandChevron } from './ExpandChevron.tsx';
import { cx } from './icon.ts';
import styles from './MoreOptions.module.css';

export interface MoreOptionsProps {
  /** The fold's button. Default: "More options". */
  readonly label?: ReactNode;
  readonly defaultOpen?: boolean;
  readonly children: ReactNode;
  readonly className?: string | undefined;
}

/** Settings most people never change, folded away below the ones they do. */
export function MoreOptions({
  label = 'More options',
  defaultOpen = false,
  children,
  className,
}: MoreOptionsProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className={cx(styles.more, className)}
      open={defaultOpen}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className={styles.summary}>
        {label}
        <ExpandChevron open={open} />
      </summary>
      <div className={styles.body}>{children}</div>
    </details>
  );
}
