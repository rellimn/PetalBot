/**
 * The open line of the flow page: one line at a time is turned into its field, in place. It
 * closes with Escape, a click outside it, or opening another; closing keeps the edit.
 */
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';

/** A line: its block id (`trigger`, `trigger:<index>`) and its key (`lines.ts`, `check:<path>`). */
export interface OpenLine {
  readonly target: string;
  readonly key: string;
}

/** The DOM id-ish key a closed line carries (`data-line`), to find it again after closing. */
export const lineId = (line: OpenLine): string => `${line.target}:${line.key}`;

/** One open line for the page; `close` keeps the edit. */
export function useOpenLine(): {
  readonly open: OpenLine | undefined;
  openLine(line: OpenLine): void;
  close(): void;
} {
  const [open, setOpen] = useState<OpenLine | undefined>(undefined);
  return {
    open,
    openLine: (line) => {
      setOpen(line);
    },
    close: () => {
      setOpen(undefined);
    },
  };
}

/** Floating content (popovers, menus, selects, dialogs) is portaled: clicks there stay inside. */
const FLOATING = '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"]';

/** Leaves a focused control inside `element`, so it writes what it holds (a number box). */
function blurInside(element: HTMLElement): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && element.contains(active)) active.blur();
}

/**
 * Closes on a pointerdown outside `ref` and on Escape (not one meant for a popover or dialog). While `keep` is true (a number
 * box shows an error) a click outside doesn't close it; Escape always does. The focused control
 * is left first, so what it holds is written before it unmounts.
 */
export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  onClose: (by: 'escape' | 'outside') => void,
  keep: boolean,
): void {
  const close = useEffectEvent((by: 'escape' | 'outside') => {
    const element = ref.current;
    if (element === null) return;
    if (by === 'outside' && keep) return;
    blurInside(element);
    onClose(by);
  });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || element.contains(target)) return;
      if (target instanceof Element && target.closest(FLOATING) !== null) return;
      close('outside');
    };
    // Escape in a popover, menu or dialog closes that, not the line.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof Element && target.closest(FLOATING) !== null) return;
      event.preventDefault();
      close('escape');
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [ref]);
}

const ROVE = '[data-rove]';

/**
 * Roving tabindex over the elements matching `[data-rove]` inside `ref`: one Tab stop (the last
 * focused, else the first); ArrowUp/ArrowDown move, Home/End go to the first/last.
 */
export function useRoving(ref: RefObject<HTMLElement | null>): {
  readonly onKeyDown: (event: KeyboardEvent) => void;
} {
  const [current, setCurrent] = useState<string | undefined>(undefined);
  const items = (): HTMLElement[] =>
    ref.current === null ? [] : [...ref.current.querySelectorAll<HTMLElement>(ROVE)];
  // Runs after every render: lines come and go (an open line leaves the set).
  useLayoutEffect(() => {
    const all = items();
    const at = all.find((item) => item.dataset.rove === current) ?? all[0];
    for (const item of all) item.tabIndex = item === at ? 0 : -1;
  });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const focused = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches(ROVE)) {
        setCurrent(event.target.dataset.rove);
      }
    };
    element.addEventListener('focusin', focused);
    return () => {
      element.removeEventListener('focusin', focused);
    };
  }, [ref]);
  return {
    onKeyDown: (event) => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches(ROVE)) return;
      const all = items();
      const index = all.indexOf(target);
      if (index === -1) return;
      const next =
        event.key === 'Home'
          ? all[0]
          : event.key === 'End'
            ? all.at(-1)
            : all[index + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next === undefined) return;
      event.preventDefault();
      next.focus();
    },
  };
}
