/**
 * A variable's value, read-first: the plain value and a Change button that opens the ui-sdk's
 * value edit popover. It saves on Save or Enter only, and says when the value moved while open.
 */
import { Pencil } from 'lucide-react';
import type { ReactElement } from 'react';
import type { Variable } from '@petalbot/flows';
import { IconButton, useApi, ValueEditPopover } from '@petalbot/ui-sdk';
import { writeVariableValue, type ViewerValue } from '../flows/api.ts';
import { errorText } from '../plugins/actions.tsx';
import { shownValue } from './values.ts';
import styles from './variables.module.css';

/** The value of a variable, read-first: plain text and an Edit popover. */
export function ValueEdit({
  variable,
  value,
  label,
  viewer,
  onSaved,
}: {
  readonly variable: Variable;
  readonly value: unknown;
  /** "raids" or "Mia's hugs"; the button is "Change <label>". */
  readonly label: string;
  readonly viewer?: ViewerValue;
  readonly onSaved: () => void;
}): ReactElement {
  const api = useApi();

  const write = async (draft: number | string | boolean): Promise<string | null> => {
    try {
      await writeVariableValue(
        api,
        variable.id,
        draft,
        viewer && {
          platform: viewer.platform,
          userId: viewer.userId,
          displayName: viewer.displayName,
        },
      );
      onSaved();
      return null;
    } catch (error) {
      return errorText(error);
    }
  };

  return (
    <span className={styles.value}>
      <span>{shownValue(value)}</span>
      <ValueEditPopover
        type={variable.type}
        value={value}
        label={label}
        show={shownValue}
        trigger={<IconButton size="sm" variant="ghost" icon={Pencil} label={`Change ${label}`} />}
        write={write}
      />
    </span>
  );
}
