import { CircleAlert, CircleCheck, CirclePause, Radio, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './Status.module.css';

export type StatusTone = 'danger' | 'warning' | 'live' | 'ok' | 'off';

const ICONS = {
  danger: CircleAlert,
  warning: TriangleAlert,
  live: Radio,
  ok: CircleCheck,
  off: CirclePause,
};

/**
 * A state worth noticing, as an icon and text (never colour alone). Mark exceptions only: a
 * running plugin or an enabled command shows nothing. `ok` is for where people troubleshoot a
 * connection, which shows its healthy state too.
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
