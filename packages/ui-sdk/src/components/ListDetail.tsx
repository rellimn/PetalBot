import { ChevronLeft } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import styles from './ListDetail.module.css';

export interface ListDetailProps {
  readonly list: ReactNode;
  readonly detail: ReactNode;
  /** On narrow widths the detail replaces the list while this is true. */
  readonly showDetail: boolean;
  /** The back link's text, e.g. "Commands". */
  readonly backLabel: string;
  /** The page wraps it in its leave guard. */
  readonly onBack: () => void;
}

/** Below this width of the page area, list and detail are separate screens. */
const NARROW = 720;

/**
 * A list on the left and the selected item's detail on the right. When the page area is narrow
 * (phones), the list and the detail are separate screens: the detail shows while `showDetail`,
 * with a back link above it.
 */
export function ListDetail({ list, detail, showDetail, backLabel, onBack }: ListDetailProps) {
  const root = useRef<HTMLDivElement>(null);
  const detailPane = useRef<HTMLDivElement>(null);
  const listPane = useRef<HTMLDivElement>(null);
  const shown = useRef(showDetail);
  useEffect(() => {
    if (shown.current === showDetail) return;
    shown.current = showDetail;
    const width = root.current?.clientWidth ?? 0;
    if (width === 0 || width >= NARROW) return;
    if (showDetail) {
      const heading = detailPane.current?.querySelector<HTMLElement>('h1, h2, h3');
      if (heading) {
        if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
        heading.focus();
      }
    } else {
      listPane.current?.querySelector<HTMLElement>('[aria-current]')?.focus();
    }
  }, [showDetail]);
  return (
    <div ref={root} className={styles.root} data-show={showDetail ? 'detail' : 'list'}>
      <div className={styles.grid}>
        <div ref={listPane} className={styles.list}>
          {list}
        </div>
        <div ref={detailPane} className={styles.detail}>
          <button type="button" className={styles.back} onClick={onBack}>
            <ChevronLeft size={16} aria-hidden />
            {backLabel}
          </button>
          {detail}
        </div>
      </div>
    </div>
  );
}
