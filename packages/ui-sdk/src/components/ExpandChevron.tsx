import { ChevronDown, ChevronLeft } from '../icons/icons.generated.ts';
import styles from './ExpandChevron.module.css';

/** The expansion indicator for anything that folds open: left when closed, down when open. */
export function ExpandChevron({ open }: { readonly open: boolean }) {
  const Icon = open ? ChevronDown : ChevronLeft;
  return <Icon size={16} aria-hidden className={styles.chevron} />;
}
