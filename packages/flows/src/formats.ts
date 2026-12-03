/** How values become text, and the template formats (`| duration`, `| plural 'a' 'b'`). */
import type { Format } from './template.ts';
import { formatTime, localTimeZone } from './time.ts';
import type { FlowType } from './types.ts';

export type FormatName =
  'duration' | 'number' | 'count' | 'upper' | 'lower' | 'plural' | 'date' | 'datetime' | 'relative';

/** How many literal arguments each format takes. */
export const FORMAT_ARITY: Readonly<Record<FormatName, number>> = {
  duration: 0,
  number: 0,
  count: 2,
  upper: 0,
  lower: 0,
  plural: 2,
  date: 0,
  datetime: 0,
  relative: 0,
};

/** What rendering needs beyond the value: the instance's zone, the time, the value's type. */
export interface FormatOptions {
  readonly timeZone?: string;
  readonly now?: number;
  /** A `time` shows as `21:30` without a format. */
  readonly type?: FlowType;
}

/** Formats with an optional last argument: `count 'hug' 'hugs' 'separated'` (702,433 hugs). */
export const FORMAT_OPTION: Readonly<Partial<Record<FormatName, string>>> = { count: 'separated' };

export function isFormatName(name: string): name is FormatName {
  return Object.hasOwn(FORMAT_ARITY, name);
}

/**
 * What each format takes and gives, in the order the value picker offers them. `plural` gives only
 * the word ("hugs"); `count` gives the number and the word ("12 hugs").
 */
export const FORMAT_TYPES: Readonly<
  Record<FormatName, { readonly takes: readonly FlowType['kind'][]; readonly gives: 'text' }>
> = {
  number: { takes: ['number'], gives: 'text' },
  duration: { takes: ['number'], gives: 'text' },
  count: { takes: ['number'], gives: 'text' },
  plural: { takes: ['number'], gives: 'text' },
  upper: { takes: ['text', 'viewer'], gives: 'text' },
  lower: { takes: ['text', 'viewer'], gives: 'text' },
  date: { takes: ['time'], gives: 'text' },
  datetime: { takes: ['time'], gives: 'text' },
  relative: { takes: ['time'], gives: 'text' },
};

/** The formats that make sense for a value of `type`, as the value picker offers them. */
export function formatsFor(type: FlowType): readonly FormatName[] {
  return (Object.keys(FORMAT_TYPES) as FormatName[]).filter((name) =>
    FORMAT_TYPES[name].takes.includes(type.kind),
  );
}

/** The type a chain of formats ends with, or the first format that doesn't fit what it gets. */
export function chainType(
  type: FlowType,
  formats: readonly Format[],
): { ok: true; type: FlowType } | { ok: false; at: number; format: FormatName; got: FlowType } {
  let current = type;
  for (const [at, format] of formats.entries()) {
    const { takes, gives } = FORMAT_TYPES[format.name];
    if (!takes.includes(current.kind)) return { ok: false, at, format: format.name, got: current };
    current = { kind: gives };
  }
  return { ok: true, type: current };
}

const numbers = new Intl.NumberFormat('en');

/** Seconds as `1h 2m`, `2m 5s` or `45s`. */
function duration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${String(h)}h ${String(m)}m`;
  if (m > 0) return `${String(m)}m ${String(s)}s`;
  return `${String(s)}s`;
}

/** A value as text: yes/no for booleans, a viewer's display name, lists joined with commas. */
export function toText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) return value.map(toText).join(', ');
  if (
    typeof value === 'object' &&
    'displayName' in value &&
    typeof value.displayName === 'string'
  ) {
    return value.displayName;
  }
  return JSON.stringify(value);
}

function apply(format: Format, value: unknown, options: FormatOptions): unknown {
  const time = { timeZone: options.timeZone ?? localTimeZone(), now: options.now ?? Date.now() };
  switch (format.name) {
    case 'duration':
      return typeof value === 'number' ? duration(value) : value;
    case 'number':
      return typeof value === 'number' ? numbers.format(value) : value;
    case 'upper':
      return toText(value).toUpperCase();
    case 'lower':
      return toText(value).toLowerCase();
    case 'count': {
      const number =
        typeof value === 'number' && format.args[2]?.value === FORMAT_OPTION.count
          ? numbers.format(value)
          : toText(value);
      return `${number} ${String((value === 1 ? format.args[0] : format.args[1])?.value ?? '')}`;
    }
    case 'plural':
      return value === 1 ? format.args[0]?.value : format.args[1]?.value;
    case 'date':
    case 'datetime':
    case 'relative':
      return typeof value === 'number' ? formatTime(value, format.name, time) : value;
  }
}

export function formatValue(
  value: unknown,
  formats: readonly Format[],
  options: FormatOptions = {},
): string {
  if (formats.length === 0 && options.type?.kind === 'time' && typeof value === 'number') {
    return formatTime(value, 'time', {
      timeZone: options.timeZone ?? localTimeZone(),
      now: options.now ?? Date.now(),
    });
  }
  return toText(
    formats.reduce<unknown>((current, format) => apply(format, current, options), value),
  );
}
