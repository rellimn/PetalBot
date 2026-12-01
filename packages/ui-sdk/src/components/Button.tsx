import { Slot } from 'radix-ui';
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

export interface ButtonLinkProps extends ComponentProps<'a'> {
  readonly variant?: Exclude<ButtonVariant, 'danger'>;
  readonly size?: 'md' | 'sm';
  readonly icon?: IconComponent;
  /**
   * Styles the one child element (a router's link component) instead of rendering an `<a>`;
   * the icon goes before the child's content.
   */
  readonly asChild?: boolean;
}

/**
 * A link that looks like a `Button`: it goes somewhere (another page, a top-level navigation
 * such as a login) instead of acting on this one. A plain `href` works in plugins (the panel
 * navigates in-app); the host passes its router's link with `asChild`. A link can't be disabled:
 * render a disabled `Button` while it can't be followed.
 */
export function ButtonLink({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  asChild = false,
  className,
  children,
  ...rest
}: ButtonLinkProps) {
  const Root = asChild ? Slot.Root : 'a';
  return (
    <Root
      {...rest}
      className={cx(styles.button, styles.link, className)}
      data-variant={variant}
      data-size={size}
    >
      {Icon ? <Icon size={16} aria-hidden /> : null}
      <Slot.Slottable>{children}</Slot.Slottable>
    </Root>
  );
}
