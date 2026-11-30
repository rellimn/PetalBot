/**
 * Number boxes for values that can't hold NaN (a flow draft is JSON): the box keeps what was
 * typed and shows why it isn't used, the stored value stays the last valid number.
 */
import { useState } from 'react';

/** What a rejected box shows, and the stored value it was rejected against. */
interface Rejected {
  readonly value: number | undefined;
  readonly error: string | undefined;
  readonly against: number | undefined;
}

/** A number box for a value that can't hold NaN: `write` gets only values `check` accepts. */
export function useNumberField(
  stored: number | undefined,
  write: (value: number | undefined) => void,
  check?: (value: number) => string | undefined,
): {
  readonly value: number | undefined;
  readonly onChange: (value: number | undefined) => void;
  readonly error: string | undefined;
} {
  const [rejected, setRejected] = useState<Rejected | undefined>(undefined);
  // Once the stored value moves (Discard, another edit), what was typed against it is gone.
  const current = rejected !== undefined && Object.is(rejected.against, stored) ? rejected : null;
  return {
    value: current === null ? stored : current.value,
    error: current?.error,
    onChange: (value) => {
      if (value === undefined) {
        // An empty box: the caller decides (optional values clear, required ones stay).
        setRejected({ value, error: undefined, against: stored });
        write(undefined);
        return;
      }
      const error = Number.isNaN(value) ? 'Enter a number' : check?.(value);
      if (error === undefined) {
        setRejected(undefined);
        write(value);
      } else {
        setRejected({ value, error, against: stored });
      }
    },
  };
}

/** The check for a flow number type: whole numbers and min/max. */
export function numberCheck(type: {
  readonly integer?: boolean;
  readonly min?: number;
  readonly max?: number;
}): (value: number) => string | undefined {
  return (value) => {
    if (type.integer === true && !Number.isInteger(value)) return 'Use a whole number';
    const { min, max } = type;
    const low = min !== undefined && value < min;
    const high = max !== undefined && value > max;
    if (!low && !high) return undefined;
    if (min !== undefined && max !== undefined) {
      return `Use a number from ${String(min)} to ${String(max)}`;
    }
    return min !== undefined ? `Use ${String(min)} or more` : `Use ${String(max)} or less`;
  };
}
