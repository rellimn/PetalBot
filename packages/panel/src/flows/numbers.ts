/**
 * Number boxes for values that can't hold NaN (a flow draft is JSON): the box keeps what was
 * typed and says what is wrong as it is typed, but writes only when it is left (blur or Enter)
 * and only a value the check accepts, so nothing half-typed (the 1 of 1500) reaches the draft.
 */
import { createContext, use, useEffect, useId, useState, type KeyboardEvent } from 'react';

/**
 * Where number boxes report what they hold that the draft doesn't have yet: an error, or `''` for
 * a valid number not written yet (the flow page: Save waits while any box has an error, and the
 * footer counts either as a change).
 */
type ReportNumberError = (id: string, error: string | undefined) => void;
const NumberErrors = createContext<ReportNumberError | undefined>(undefined);
export const NumberErrorsProvider = NumberErrors.Provider;

/** The reporter of the nearest `NumberErrorsProvider`, if any. */
export const useNumberErrorReport = (): ReportNumberError | undefined => use(NumberErrors);

/**
 * The errors the number boxes below a `NumberErrorsProvider` show, and the stable reporter.
 * `forward` gets every report too (an open line keeps its own list and tells the page).
 */
export function useNumberErrorRegistry(
  forward?: ReportNumberError,
): readonly [ReadonlyMap<string, string>, ReportNumberError] {
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [report] = useState<ReportNumberError>(() => (id: string, error: string | undefined) => {
    forward?.(id, error);
    setErrors((current) => {
      if (current.get(id) === error) return current;
      const next = new Map(current);
      if (error === undefined) next.delete(id);
      else next.set(id, error);
      return next;
    });
  });
  return [errors, report];
}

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

/**
 * A number box for a value that can't hold NaN: `write` gets only values `check` accepts.
 * `required`: an emptied box says "Enter a number" (and keeps the stored value).
 */
export function useNumberField(
  stored: number | undefined,
  write: (value: number | undefined) => void,
  check?: (value: number) => string | undefined,
  options: { readonly required?: boolean } = {},
): NumberField {
  const [typed, setTyped] = useState<Typed | undefined>(undefined);
  // Once the stored value moves (Discard, another edit), what was typed over it is gone.
  const current = typed !== undefined && Object.is(typed.against, stored) ? typed : undefined;
  const value = current === undefined ? stored : current.value;
  const error =
    current === undefined
      ? undefined
      : value === undefined
        ? options.required === true
          ? 'Enter a number'
          : undefined
        : Number.isNaN(value)
          ? 'Enter a number'
          : check?.(value);
  const id = useId();
  const report = use(NumberErrors);
  // Typed and valid, not written yet: '' (a change the draft doesn't have yet).
  const state = error ?? (current === undefined ? undefined : '');
  useEffect(() => {
    report?.(id, state);
    return () => {
      report?.(id, undefined);
    };
  }, [report, id, state]);
  const commit = () => {
    if (current === undefined || error !== undefined) return;
    if (current.value === undefined) {
      // An empty box over nothing stored changes nothing; over a value it clears it.
      setTyped(undefined);
      if (stored !== undefined) write(undefined);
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
