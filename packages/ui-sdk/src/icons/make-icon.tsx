import type { ComponentType } from 'react';

/**
 * One of the UI SDK's icons: an `IconComponent` that also takes a class name (the ui-sdk's own
 * components position their icons with it).
 */
export type MaterialIcon = ComponentType<{
  size?: number | string;
  'aria-hidden'?: boolean;
  className?: string | undefined;
}>;

/** Turns one Material Symbols path (view box `0 -960 960 960`) into an icon component. */
export const makeIcon = (name: string, path: string): MaterialIcon => {
  const Icon: MaterialIcon = ({ size = 16, 'aria-hidden': ariaHidden, className }) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 -960 960 960"
      fill="currentColor"
      aria-hidden={ariaHidden}
      focusable="false"
      className={className}
      data-icon={name}
    >
      <path d={path} />
    </svg>
  );
  Icon.displayName = name;
  return Icon;
};
