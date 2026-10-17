import { useEffect, useState } from 'react';
import { Button, type ButtonProps } from './Button.tsx';
import styles from './ConfirmButton.module.css';

export type ConfirmButtonProps = Omit<ButtonProps, 'onClick'> & {
  /** The label while it waits for the second click, e.g. "Confirm reset". */
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  /** How long the second click is awaited, in milliseconds. Default 3000. */
  readonly armedMs?: number;
};

/** A second click this soon after arming is a double click, not a confirmation. */
const DOUBLE_CLICK_MS = 350;

/**
 * A button that asks for a second click: the first one arms it (showing `confirmLabel` in the
 * danger tone), the second confirms. For quick, recoverable actions; use `ConfirmDialog` for
 * permanent ones. Arming is announced to screen readers, and `confirmLabel` replaces a given
 * `aria-label` while armed.
 */
export function ConfirmButton({
  confirmLabel,
  onConfirm,
  armedMs = 3000,
  variant,
  children,
  onBlur,
  onKeyDown,
  'aria-label': ariaLabel,
  ...rest
}: ConfirmButtonProps) {
  const [armedAt, setArmedAt] = useState<number | null>(null);
  useEffect(() => {
    if (armedAt === null) return undefined;
    const timer = setTimeout(() => {
      setArmedAt(null);
    }, armedMs);
    return () => {
      clearTimeout(timer);
    };
  }, [armedAt, armedMs]);
  const armed = armedAt !== null;
  return (
    <>
      <Button
        {...rest}
        aria-label={armed ? confirmLabel : ariaLabel}
        variant={armedAt === null ? (variant ?? 'secondary') : 'danger'}
        onClick={() => {
          if (armedAt === null) {
            setArmedAt(Date.now());
          } else if (Date.now() - armedAt >= DOUBLE_CLICK_MS) {
            setArmedAt(null);
            onConfirm();
          }
        }}
        onBlur={(event) => {
          setArmedAt(null);
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setArmedAt(null);
          // A held key repeats the activation, which would arm and confirm in one press.
          if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
          onKeyDown?.(event);
        }}
      >
        {armedAt === null ? children : confirmLabel}
      </Button>
      <span role="status" className={styles.status}>
        {armed ? `${confirmLabel}: press again` : ''}
      </span>
    </>
  );
}
