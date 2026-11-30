/**
 * A small square in the platform's color, named by its label (Twitch).
 */
import styles from '../panel.module.css';
import { usePlatforms } from './hooks.ts';

export function PlatformMarker({ platform }: { readonly platform: string }) {
  const known = usePlatforms().get(platform);
  return (
    <span
      role="img"
      aria-label={known?.label ?? platform}
      title={known?.label ?? platform}
      className={styles.marker}
      style={known?.accent ? { background: known.accent } : undefined}
    />
  );
}
