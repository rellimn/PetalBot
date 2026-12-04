import { Popover as RadixPopover } from 'radix-ui';
import {
  useRef,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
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
   * The side it opens on (default below). With a side set, it opens below at full width on
   * phones (the panel's 720 px breakpoint).
   */
  readonly side?: 'bottom' | 'left';
  /**
   * With `side="left"`: the field it belongs to, and whether it opens below that field instead
   * (decide it when opening with `fitsBelow(field)`). Below, it is aligned to the field's right
   * edge, shrinks to the room and never flips over the field.
   */
  readonly belowOf?: RefObject<Element | null>;
  readonly below?: boolean;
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

/**
 * Where a popover opening on the left lines up: the left edge of the side panel (`aside`) the
 * element sits in, at the element's height; the element itself outside a side panel.
 */
export function leftOfPanel(element: Element): DOMRect {
  const rect = element.getBoundingClientRect();
  const panel = element.closest('aside');
  if (panel === null) return rect;
  return new DOMRect(panel.getBoundingClientRect().left, rect.top, 0, rect.height);
}

/**
 * The room under its field a popover with `belowOf` needs to open there: a usable picker (about
 * ten rows) or value popover; taller content scrolls inside it.
 */
export const MIN_ROOM_BELOW = 362;

/** Whether a popover with `belowOf` opens below `field` now (call it when opening). */
export function fitsBelow(field: Element | null): boolean {
  if (field === null || isPhone()) return false;
  return window.innerHeight - field.getBoundingClientRect().bottom >= MIN_ROOM_BELOW;
}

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
 * Scrolls `element` up just enough when a popover opening below it wouldn't fit (Commands,
 * phones), so the popover doesn't flip over the text it edits. Nothing moves when scrolling can't
 * make the room (the end of the page; the popover opens above then), nor beside a side panel on
 * desktop (it opens to the left).
 */
export function makeRoomBelow(element: Element | null, side: 'bottom' | 'left' | undefined): void {
  if (element === null || (side === 'left' && !isPhone())) return;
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
  belowOf,
  below = false,
  open,
  onOpenChange,
  onOpenAutoFocus,
  onCloseAutoFocus,
  className,
  children,
}: PopoverProps) {
  const phone = usePhoneWidth();
  const wide = side !== undefined && phone;
  const triggerElement = useRef<HTMLButtonElement>(null);
  // On the left: next to the side panel, not over it (an element anchor or the trigger).
  const besidePanel = useRef({
    getBoundingClientRect: (): DOMRect => {
      const base = anchor?.current ?? triggerElement.current;
      if (base === null) return new DOMRect();
      return base instanceof Element ? leftOfPanel(base) : base.getBoundingClientRect();
    },
  });
  const underField = below && !wide && belowOf !== undefined;
  const onLeft = side === 'left' && !wide && !underField;
  return (
    <RadixPopover.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
    >
      {trigger === undefined ? null : (
        <RadixPopover.Trigger ref={triggerElement} asChild>
          {trigger}
        </RadixPopover.Trigger>
      )}
      {onLeft ? (
        <RadixPopover.Anchor virtualRef={besidePanel} />
      ) : underField ? (
        <RadixPopover.Anchor virtualRef={belowOf} />
      ) : anchor === undefined ? null : (
        <RadixPopover.Anchor virtualRef={anchor} />
      )}
      <RadixPopover.Portal>
        <RadixPopover.Content
          className={cx(styles.content, className)}
          align={wide ? 'center' : underField ? 'end' : align}
          side={wide || underField ? 'bottom' : (side ?? 'bottom')}
          sideOffset={6}
          // Flips and shifts at the window edge; the content scrolls when taller than the room.
          // Under its field it stays there and shrinks instead (flipping would hide the field).
          avoidCollisions={!underField}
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
