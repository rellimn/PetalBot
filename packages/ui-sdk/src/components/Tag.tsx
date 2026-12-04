import type { ReactNode } from 'react';
import styles from './Tag.module.css';

/**
 * A neutral label for a category (Dev only, Default, Built-in). Never a state: use `Status`.
 * `outline`: marks something that differs from its default (Custom, "continue on fail").
 */
export function Tag({
  children,
  variant,
}: {
  readonly children: ReactNode;
  readonly variant?: 'outline';
}) {
  return (
    <span className={styles.tag} data-variant={variant}>
      {children}
    </span>
  );
}
