import type { ReactNode } from 'react';
import styles from './Tag.module.css';

/** A neutral label for a category (Dev only, Default, Built-in). Never a state: use `Status`. */
export function Tag({ children }: { readonly children: ReactNode }) {
  return <span className={styles.tag}>{children}</span>;
}
