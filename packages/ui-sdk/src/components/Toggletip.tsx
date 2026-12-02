import { Info } from '../icons/icons.generated.ts';
import type { ReactNode } from 'react';
import { IconButton } from './IconButton.tsx';
import { Popover } from './Popover.tsx';
import styles from './Toggletip.module.css';

export interface ToggletipProps {
  /** The button's accessible name ("About Cooldown"). */
  readonly label: string;
  /** A few sentences: a rule, a consequence or a concept. */
  readonly children: ReactNode;
}

/** An (i) button that opens a few sentences on click, tap or keyboard; Escape closes it. */
export function Toggletip({ label, children }: ToggletipProps) {
  return (
    <Popover
      label={label}
      align="start"
      className={styles.popover}
      trigger={<IconButton label={label} icon={Info} size="sm" className={styles.button} />}
    >
      <div className={styles.text}>{children}</div>
    </Popover>
  );
}
