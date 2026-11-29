import type { ReactNode } from 'react';
import styles from './Banner.module.css';
import { TONE_ICONS } from './tone-icons.ts';

export interface BannerProps {
  readonly tone?: 'info' | 'success' | 'warning' | 'danger';
  readonly children: ReactNode;
  /** A button at the end of the banner. */
  readonly action?: ReactNode;
}

/** A page-wide state ("Currency is not running."), at the top of the page. */
export function Banner({ tone = 'info', children, action }: BannerProps) {
  const Icon = TONE_ICONS[tone];
  return (
    <div className={styles.banner} data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon size={16} aria-hidden className={styles.icon} />
      <div className={styles.text}>{children}</div>
      {action !== undefined ? <div>{action}</div> : null}
    </div>
  );
}
