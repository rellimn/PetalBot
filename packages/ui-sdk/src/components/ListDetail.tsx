import { ChevronLeft } from '../icons/icons.generated.ts';
import { useEffect, useRef, type ReactNode } from 'react';
import styles from './ListDetail.module.css';

export interface ListDetailProps {
  readonly list: ReactNode;
  /** `null`: no detail column for now (a view with nothing to select); the list takes it all. */
  readonly detail: ReactNode;
  /** On narrow widths the detail replaces the list while this is true. */
  readonly showDetail: boolean;
  /** The back link's text, e.g. "Commands". */
  readonly backLabel: string;
  /** The page wraps it in its leave guard. */
  readonly onBack: () => void;
  /**
   * Change it (e.g. a number you increase) to move the focus to the detail's heading once it has one, at any
   * width: after creating, deleting or closing something the focus would otherwise drop to the
   * page.
   */
  readonly focusRequest?: number;
  /**
   * Which column takes the spare width: the detail (default; a narrow list of names beside an
   * editor) or the list (a wide table beside a narrow detail column).
   */
  readonly grow?: 'detail' | 'list';
}

/** Below this width of the page area, list and detail are separate screens. */
const NARROW = 720;

/**
 * A list on the left and the selected item's detail on the right. When the page area is narrow
 * (phones), the list and the detail are separate screens: the detail shows while `showDetail`,
 * with a back link above it.
 */
export function ListDetail({
  list,
  detail,
  showDetail,
  backLabel,
  onBack,
  focusRequest,
  grow = 'detail',
}: ListDetailProps) {
  const root = useRef<HTMLDivElement>(null);
  const detailPane = useRef<HTMLDivElement>(null);
  const listPane = useRef<HTMLDivElement>(null);
  const shown = useRef(showDetail);
  const requested = useRef(focusRequest);
  // A focus request waiting for the detail's heading (it may still be loading).
  const focusPending = useRef(false);
  useEffect(() => {
    if (requested.current === focusRequest) return;
    requested.current = focusRequest;
    focusPending.current = true;
  }, [focusRequest]);
  useEffect(() => {
    if (!focusPending.current) return;
    // On narrow widths with the list showing the detail is hidden: the list keeps the focus.
    const width = root.current?.clientWidth ?? 0;
    if (!showDetail && width > 0 && width < NARROW) {
      focusPending.current = false;
      return;
    }
    const heading = detailPane.current?.querySelector<HTMLElement>('h1, h2, h3');
    if (!heading) return;
    focusPending.current = false;
    if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
    heading.focus();
  });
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
    <div
      ref={root}
      className={styles.root}
      data-show={showDetail ? 'detail' : 'list'}
      data-grow={grow}
      data-single={detail === null ? 'true' : undefined}
    >
      <div className={styles.grid}>
        <div ref={listPane} className={styles.list}>
          {list}
        </div>
        {detail === null ? null : (
          <div ref={detailPane} className={styles.detail}>
            <button type="button" className={styles.back} onClick={onBack}>
              <ChevronLeft size={16} aria-hidden />
              {backLabel}
            </button>
            {detail}
          </div>
        )}
      </div>
    </div>
  );
}
