import { Popover as RadixPopover } from 'radix-ui';
import {
  useLayoutEffect,
  useRef,
  useState,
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
   * With `side="left"`: open below the anchor instead when this much room (px, asked when it
   * opens) is free under it, so it covers neither the anchor nor what is beside it.
   */
  readonly belowIfFits?: () => number;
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

/** Room a popover below a field needs before the field is scrolled up for it. */
const ROOM_BELOW = 360;

/**
 * Scrolls `element` up when a popover opening below it wouldn't fit (Commands, phones), so the
 * popover doesn't flip over the text it edits. Beside a side panel on desktop it opens to the
 * left and nothing moves.
 */
export function makeRoomBelow(element: Element | null, side: 'bottom' | 'left' | undefined): void {
  if (element === null || (side === 'left' && !isPhone())) return;
  if (window.innerHeight - element.getBoundingClientRect().bottom >= ROOM_BELOW) return;
  element.scrollIntoView({ block: 'start' });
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
  belowIfFits,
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
  // Decided when it opens: below the anchor if it fits there whole, else beside the panel.
  const [below, setBelow] = useState(false);
  useLayoutEffect(() => {
    if (open !== true || side !== 'left' || belowIfFits === undefined) return;
    const base = anchor?.current ?? triggerElement.current;
    if (base === null) return;
    setBelow(window.innerHeight - base.getBoundingClientRect().bottom >= belowIfFits());
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const onLeft = side === 'left' && !wide && !below;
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
      ) : anchor === undefined ? null : (
        <RadixPopover.Anchor virtualRef={anchor} />
      )}
      <RadixPopover.Portal>
        <RadixPopover.Content
          className={cx(styles.content, className)}
          align={wide ? 'center' : align}
          side={wide || below ? 'bottom' : (side ?? 'bottom')}
          sideOffset={6}
          // Flips and shifts at the window edge; the content scrolls when taller than the room.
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
