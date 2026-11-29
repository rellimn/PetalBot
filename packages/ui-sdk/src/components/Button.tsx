import { useEffect, useState, type ComponentProps } from 'react';
import styles from './Button.module.css';
import { playBounce, type ButtonFeedback } from './feedback.ts';
import { cx, type IconComponent } from './icon.ts';
import { Spinner } from './Spinner.tsx';

/** primary: the next step (one per view); tertiary: the page's main action next to a save scope. */
export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'ghost' | 'danger';

export interface ButtonProps extends ComponentProps<'button'> {
  readonly variant?: ButtonVariant;
  readonly size?: 'md' | 'sm';
  readonly icon?: IconComponent;
  /** Shows a spinner and disables the button. */
  readonly loading?: boolean;
  /**
   * Shows the spinner only after this many milliseconds of `loading`, so a fast action doesn't
   * flash one. The button is disabled at once.
   */
  readonly loadingDelay?: number;
  /** `bounce` for repeated, additive quick actions whose result shows a moment later. */
  readonly feedback?: ButtonFeedback;
}

/** True once `loading` has lasted `delay` milliseconds. */
function useDelayed(loading: boolean, delay: number): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!loading || delay <= 0) return undefined;
    const timer = setTimeout(() => {
      setShown(true);
    }, delay);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [loading, delay]);
  return loading && (delay <= 0 || shown);
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  loading = false,
  loadingDelay = 0,
  feedback = 'subtle',
  disabled,
  type = 'button',
  className,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const spinning = useDelayed(loading, loadingDelay);
  return (
    <button
      {...rest}
      type={type}
      className={cx(styles.button, className)}
      data-variant={variant}
      data-size={size}
      disabled={disabled === true || loading}
      aria-busy={loading ? true : undefined}
      onClick={(event) => {
        if (feedback === 'bounce') playBounce(event.currentTarget);
        onClick?.(event);
      }}
    >
      {spinning ? <Spinner size={16} label={null} /> : Icon ? <Icon size={16} aria-hidden /> : null}
      {children}
    </button>
  );
}
