import { Popover as RadixPopover } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';
import { cx } from './icon.ts';
import styles from './Popover.module.css';

export interface PopoverProps {
  /** The element that opens the popover (must accept a ref, like Button). */
  readonly trigger: ReactElement;
  /** Accessible name of the popover content. */
  readonly label?: string;
  readonly align?: 'start' | 'center' | 'end';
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

export function Popover({
  trigger,
  label,
  align = 'end',
  open,
  onOpenChange,
  onOpenAutoFocus,
  onCloseAutoFocus,
  className,
  children,
}: PopoverProps) {
  return (
    <RadixPopover.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
    >
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          className={cx(styles.content, className)}
          align={align}
          sideOffset={6}
          // Flips and shifts at the window edge; the content scrolls when taller than the room.
          collisionPadding={8}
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
