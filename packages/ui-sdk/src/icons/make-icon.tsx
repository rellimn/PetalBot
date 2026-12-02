import type { IconComponent } from '../components/icon.ts';

/** Turns one Material Symbols path (view box `0 -960 960 960`) into an icon component. */
export const makeIcon = (name: string, path: string): IconComponent => {
  const Icon: IconComponent = ({ size = 16, 'aria-hidden': ariaHidden }) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 -960 960 960"
      fill="currentColor"
      aria-hidden={ariaHidden}
      focusable="false"
      data-icon={name}
    >
      <path d={path} />
    </svg>
  );
  Icon.displayName = name;
  return Icon;
};
