import { Undo } from '../icons/icons.generated.ts';
import styles from './Field.module.css';
import { IconButton } from './IconButton.tsx';
import { Tag } from './Tag.tsx';

export interface ResetToDefaultProps {
  /** Whether the value differs from its declared default; nothing shows otherwise. */
  readonly changed: boolean;
  /** Puts the default into the draft. Left out in read-only views: only "Custom" shows. */
  readonly onReset?: () => void;
}

/**
 * "Custom" and a reset button, for values with a declared default. `Field` shows it through
 * its `reset` prop; use it directly only for values that aren't a `Field` (e.g. a closed line).
 */
export function ResetToDefault({ changed, onReset }: ResetToDefaultProps) {
  if (!changed) return null;
  return (
    <span className={styles.reset}>
      <Tag variant="outline">Custom</Tag>
      {onReset === undefined ? null : (
        <IconButton label="Reset to default" icon={Undo} size="sm" onClick={onReset} />
      )}
    </span>
  );
}
