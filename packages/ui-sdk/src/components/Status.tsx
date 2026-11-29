import { CircleAlert, CirclePause, Radio, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './Status.module.css';

export type StatusTone = 'danger' | 'warning' | 'live' | 'off';

const ICONS = { danger: CircleAlert, warning: TriangleAlert, live: Radio, off: CirclePause };

/**
 * A state worth noticing, as an icon and text (never colour alone). Mark exceptions only:
 * a running plugin or an enabled command shows nothing.
 */
export function Status({
  tone,
  children,
}: {
  readonly tone: StatusTone;
  readonly children: ReactNode;
}) {
  const Icon = ICONS[tone];
  return (
    <span className={styles.status} data-tone={tone}>
      <Icon size={16} aria-hidden />
      {children}
    </span>
  );
}
