/**
 * Number boxes for values that can't hold NaN (a flow draft is JSON): the box keeps what was
 * typed and says what is wrong as it is typed, but writes only when it is left (blur or Enter)
 * and only a value the check accepts, so nothing half-typed (the 1 of 1500) reaches the draft.
 */
import { useState, type KeyboardEvent } from 'react';

/** What the box holds while it differs from the stored value, and the value it was typed over. */
interface Typed {
  readonly value: number | undefined;
  readonly against: number | undefined;
}

export interface NumberField {
  readonly value: number | undefined;
  readonly onChange: (value: number | undefined) => void;
  /** Writes what was typed when the check accepts it; pass as the box's `onBlur`. */
  readonly commit: () => void;
  /** Enter commits too. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly error: string | undefined;
}

/** A number box for a value that can't hold NaN: `write` gets only values `check` accepts. */
export function useNumberField(
  stored: number | undefined,
  write: (value: number | undefined) => void,
  check?: (value: number) => string | undefined,
): NumberField {
  const [typed, setTyped] = useState<Typed | undefined>(undefined);
  // Once the stored value moves (Discard, another edit), what was typed over it is gone.
  const current = typed !== undefined && Object.is(typed.against, stored) ? typed : undefined;
  const value = current === undefined ? stored : current.value;
  const error =
    current === undefined || value === undefined
      ? undefined
      : Number.isNaN(value)
        ? 'Enter a number'
        : check?.(value);
  const commit = () => {
    if (current === undefined || error !== undefined) return;
    if (current.value === undefined) {
      // An empty box: the caller decides (optional values clear, required ones stay and say so).
      write(undefined);
      return;
    }
    setTyped(undefined);
    write(current.value);
  };
  return {
    value,
    error,
    onChange: (next) => {
      setTyped({ value: next, against: stored });
    },
    commit,
    onKeyDown: (event) => {
      if (event.key === 'Enter') commit();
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
