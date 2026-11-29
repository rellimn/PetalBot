/**
 * One way to show times in the panel, in the viewer's time zone. Times are formatted when they
 * render; they don't tick.
 */
export interface TimeOptions {
  /** Default: the browser's locale. */
  readonly locale?: string;
}

export interface RelativeTimeOptions extends TimeOptions {
  /** Default: `Date.now()`. */
  readonly now?: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Under a day: "just now" (also for a time slightly ahead, from clock skew), "5 min ago",
 * "3 h ago". Older: date and time ("18 Nov, 21:14"), with the year when it isn't this year.
 */
export function formatWhen(at: number, options: RelativeTimeOptions = {}): string {
  const now = options.now ?? Date.now();
  const ago = now - at;
  if (ago < MINUTE) return 'just now';
  if (ago < HOUR) return `${String(Math.floor(ago / MINUTE))} min ago`;
  if (ago < DAY) return `${String(Math.floor(ago / HOUR))} h ago`;
  const otherYear = new Date(at).getFullYear() !== new Date(now).getFullYear();
  return new Intl.DateTimeFormat(options.locale, {
    day: 'numeric',
    month: 'short',
    ...(otherYear ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
}

/** The full date and time with seconds, for hover titles ("18 Nov 2026, 21:14:09"). */
export function formatExact(at: number, options: TimeOptions = {}): string {
  return new Intl.DateTimeFormat(options.locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
    hourCycle: 'h23',
  }).format(at);
}

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

/** Logs and events: "11:32:05.120", with the date in front when it isn't today ("19 Nov ..."). */
export function formatDiagnostic(at: number, options: RelativeTimeOptions = {}): string {
  const date = new Date(at);
  const now = new Date(options.now ?? Date.now());
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
  const today =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (today) return clock;
  const day = new Intl.DateTimeFormat(options.locale, { day: 'numeric', month: 'short' }).format(
    at,
  );
  return `${day} ${clock}`;
}
