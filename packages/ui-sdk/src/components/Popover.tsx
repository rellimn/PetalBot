import { Popover as RadixPopover } from 'radix-ui';
import { useSyncExternalStore, type ReactElement, type ReactNode, type RefObject } from 'react';
import { cx } from './icon.ts';
import styles from './Popover.module.css';

/** Something a popover can open next to without being its trigger (a value pill in a text). */
export type PopoverAnchor = RefObject<{ getBoundingClientRect(): DOMRect } | null>;

export interface PopoverProps {
  /** The element that opens the popover (must accept a ref, like Button). Optional with `anchor`. */
  readonly trigger?: ReactElement;
  /** Where it opens instead of the trigger, measured when it opens. */
  readonly anchor?: PopoverAnchor;
  /** Accessible name of the popover content. */
  readonly label?: string;
  readonly align?: 'start' | 'center' | 'end';
  /**
   * Set it where a popover holds a form (a value picker or popover): it opens below, above when
   * there's no room below, and at full width on phones (the panel's 720 px breakpoint).
   */
  readonly side?: 'bottom';
  /** Controls the popover when given (with `onOpenChange`); it opens on its own otherwise. */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Called when it opens and would focus its first focusable element; preventDefault to choose. */
  readonly onOpenAutoFocus?: (event: Event) => void;
  /** Called when it closes and would focus the trigger again; preventDefault to choose. */
  readonly onCloseAutoFocus?: (event: Event) => void;
  /** Extra class on the floating content (a Toggletip raises its fill above surfaces). */
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

const PHONE = '(max-width: 720px)';

const subscribePhone = (onChange: () => void) => {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const media = window.matchMedia(PHONE);
  media.addEventListener('change', onChange);
  return () => {
    media.removeEventListener('change', onChange);
  };
};

const isPhone = () => typeof window.matchMedia === 'function' && window.matchMedia(PHONE).matches;

/** Room a popover below a field needs before the field is scrolled up for it. */
const ROOM_BELOW = 360;

/** The nearest ancestor of `element` that scrolls vertically, else the page. */
function scrollParent(element: Element): Element | null {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      parent.scrollHeight > parent.clientHeight
    )
      return parent;
  }
  return document.scrollingElement;
}

/**
 * Scrolls `element` up just enough when a popover opening below it wouldn't fit, so the popover
 * doesn't flip over the text it edits. Nothing moves when scrolling can't make the room (the end
 * of the page; the popover opens above then).
 */
export function makeRoomBelow(element: Element | null): void {
  if (element === null) return;
  const rect = element.getBoundingClientRect();
  const missing = ROOM_BELOW - (window.innerHeight - rect.bottom);
  if (missing <= 0 || missing > rect.top) return;
  const scroller = scrollParent(element);
  if (scroller === null) return;
  if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < missing) return;
  scroller.scrollBy({ top: missing });
}

/** Whether the page is at the panel's phone width. */
export const usePhoneWidth = (): boolean =>
  useSyncExternalStore(subscribePhone, isPhone, () => false);

export function Popover({
  trigger,
  anchor,
  label,
  align = 'end',
  side,
  open,
  onOpenChange,
  onOpenAutoFocus,
  onCloseAutoFocus,
  className,
  children,
}: PopoverProps) {
  const phone = usePhoneWidth();
  const wide = side !== undefined && phone;
  return (
    <RadixPopover.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
    >
      {trigger === undefined ? null : (
        <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      )}
      {anchor === undefined ? null : <RadixPopover.Anchor virtualRef={anchor} />}
      <RadixPopover.Portal>
        <RadixPopover.Content
          className={cx(styles.content, className)}
          align={wide ? 'center' : align}
          side="bottom"
          sideOffset={6}
          // Flips above and shifts at the window edge; the content scrolls when taller than the room.
          avoidCollisions
          collisionPadding={wide ? 16 : 8}
          data-wide={wide || undefined}
          {...(onOpenAutoFocus === undefined ? {} : { onOpenAutoFocus })}
          {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
          {...(label === undefined ? {} : { 'aria-label': label })}
        >
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
