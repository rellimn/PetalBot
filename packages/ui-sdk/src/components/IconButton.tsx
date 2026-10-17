import type { ComponentProps } from 'react';
import styles from './Button.module.css';
import type { ButtonVariant } from './Button.tsx';
import { playBounce, type ButtonFeedback } from './feedback.ts';
import { cx, type IconComponent } from './icon.ts';

export interface IconButtonProps extends ComponentProps<'button'> {
  /** Accessible name and tooltip. */
  readonly label: string;
  readonly icon: IconComponent;
  readonly variant?: ButtonVariant;
  readonly size?: 'md' | 'sm';
  /** `bounce` for repeated, additive quick actions whose result shows a moment later. */
  readonly feedback?: ButtonFeedback;
}

export function IconButton({
  label,
  icon: Icon,
  variant = 'ghost',
  size = 'md',
  feedback = 'subtle',
  type = 'button',
  className,
  onClick,
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      title={label}
      className={cx(styles.button, styles.iconOnly, className)}
      data-variant={variant}
      data-size={size}
      onClick={(event) => {
        if (feedback === 'bounce') playBounce(event.currentTarget);
        onClick?.(event);
      }}
    >
      <Icon size={size === 'sm' ? 14 : 16} aria-hidden />
    </button>
  );
}
