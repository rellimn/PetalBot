import type { ReactNode } from 'react';
import styles from './Notification.module.css';
import { TONE_ICONS } from './tone-icons.ts';

export interface NotificationProps {
  readonly tone: 'info' | 'warning' | 'danger';
  /** Bold, before the text: what happened ("Reply too long."). */
  readonly title?: ReactNode;
  /** What to do about it. */
  readonly children?: ReactNode;
  /** A button at the end. */
  readonly action?: ReactNode;
}

/** A problem tied to a form or a section, shown inside it. */
export function Notification({ tone, title, children, action }: NotificationProps) {
  const Icon = TONE_ICONS[tone];
  return (
    <div
      className={styles.notification}
      data-tone={tone}
      role={tone === 'danger' ? 'alert' : 'status'}
    >
      <Icon size={16} aria-hidden className={styles.icon} />
      <div className={styles.text}>
        {title !== undefined ? <strong className={styles.title}>{title}</strong> : null}
        {title !== undefined && children !== undefined ? ' ' : null}
        {children}
      </div>
      {action !== undefined ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
