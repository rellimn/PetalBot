import { formatDiagnostic, formatExact, formatWhen } from '../time.ts';

export interface TimeProps {
  /** Milliseconds since the epoch. */
  readonly at: number;
  /** `when` (default): relative under a day, then date and time. `diagnostic`: logs and events. */
  readonly format?: 'when' | 'diagnostic';
}

/** A point in time, with the exact date and time on hover. */
export function Time({ at, format = 'when' }: TimeProps) {
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={formatExact(at)}
      // A time never breaks over two lines (narrow table columns).
      style={
        format === 'diagnostic'
          ? { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }
          : { whiteSpace: 'nowrap' }
      }
    >
      {format === 'diagnostic' ? formatDiagnostic(at) : formatWhen(at)}
    </time>
  );
}
