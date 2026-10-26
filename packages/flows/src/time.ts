/**
 * Times are milliseconds since the epoch; people read and type them as wall times in the
 * instance's time zone. Plain TypeScript on Intl, so the server and the panel share it.
 */

export interface WallTime {
  readonly year: number;
  /** 1-12. */
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

export type TimeStyle = 'time' | 'date' | 'datetime' | 'relative';

export interface TimeOptions {
  readonly timeZone: string;
  readonly now: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (found === undefined) {
    found = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, found);
  }
  return found;
}

/** The wall time (and seconds) of an instant in a zone. */
function wallOf(ms: number, timeZone: string): WallTime & { readonly second: number } {
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(ms)
      .map((part) => [part.type, part.value]),
  );
  const number = (key: string) => Number(parts[key]);
  return {
    year: number('year'),
    month: number('month'),
    day: number('day'),
    hour: number('hour'),
    minute: number('minute'),
    second: number('second'),
  };
}

const utcOf = (wall: WallTime, second = 0) =>
  Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, second);

/** How far the zone's wall clock is ahead of UTC at an instant. */
function offsetAt(ms: number, timeZone: string): number {
  const whole = Math.floor(ms / 1000) * 1000;
  const wall = wallOf(whole, timeZone);
  return utcOf(wall, wall.second) - whole;
}

const sameWall = (ms: number, wall: WallTime, timeZone: string) => {
  const found = wallOf(ms, timeZone);
  return (
    found.year === wall.year &&
    found.month === wall.month &&
    found.day === wall.day &&
    found.hour === wall.hour &&
    found.minute === wall.minute
  );
};

/**
 * The instant a wall time names in a zone. A wall time the clock skips (spring forward) gives the
 * first instant after the gap; one it shows twice (fall back) gives the earlier instant.
 */
export function zonedToEpoch(wall: WallTime, timeZone: string): number {
  const guess = utcOf(wall);
  const before = guess - offsetAt(guess - DAY, timeZone);
  const after = guess - offsetAt(guess + DAY, timeZone);
  const valid = [before, after].filter((ms) => sameWall(ms, wall, timeZone));
  if (valid.length > 0) return Math.min(...valid);
  // In a gap: find the minute the offset changes, between the two candidates.
  let low = Math.min(before, after);
  let high = Math.max(before, after);
  const target = offsetAt(guess + DAY, timeZone);
  while (high - low > MINUTE) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
    if (offsetAt(middle, timeZone) === target) high = middle;
    else low = middle;
  }
  return high;
}

const isWall = (wall: WallTime) => {
  const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day));
  return (
    date.getUTCFullYear() === wall.year &&
    date.getUTCMonth() === wall.month - 1 &&
    date.getUTCDate() === wall.day &&
    wall.hour <= 23 &&
    wall.minute <= 59
  );
};

const CLOCK = /^(\d{1,2}):(\d{2})$/;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A time people typed: `21:30` (the next time it is 21:30, today or tomorrow), `2026-10-30 18:00`
 * or `2026-10-30T18:00` (wall time in the zone), or ISO 8601 with `Z` or an offset.
 */
export function parseTimeInput(text: string, now: number, timeZone: string): number | undefined {
  const input = text.trim();
  const clock = CLOCK.exec(input);
  if (clock) {
    const hour = Number(clock[1]);
    const minute = Number(clock[2]);
    if (hour > 23 || minute > 59) return undefined;
    const today = wallOf(now, timeZone);
    const at = zonedToEpoch({ ...today, hour, minute }, timeZone);
    if (at >= Math.floor(now / MINUTE) * MINUTE) return at;
    const next = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
    return zonedToEpoch(
      {
        year: next.getUTCFullYear(),
        month: next.getUTCMonth() + 1,
        day: next.getUTCDate(),
        hour,
        minute,
      },
      timeZone,
    );
  }
  const local = LOCAL.exec(input);
  if (local) {
    const [year, month, day, hour, minute] = local.slice(1).map(Number) as [
      number,
      number,
      number,
      number,
      number,
    ];
    const wall = { year, month, day, hour, minute };
    return isWall(wall) ? zonedToEpoch(wall, timeZone) : undefined;
  }
  if (ISO.test(input)) {
    const ms = Date.parse(input);
    return Number.isNaN(ms) ? undefined : ms;
  }
  return undefined;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Minutes as `25m`, `2h` or `1h 5m`. */
function minutesText(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${String(rest)}m`;
  return rest === 0 ? `${String(hours)}h` : `${String(hours)}h ${String(rest)}m`;
}

/** `21:30`, `25 Oct 2026`, `25 Oct 2026, 21:30`, or `in 25m` / `25m ago` / `now`. */
export function formatTime(ms: number, style: TimeStyle, options: TimeOptions): string {
  if (style === 'relative') {
    const diff = ms - options.now;
    if (Math.abs(diff) < MINUTE) return 'now';
    return diff > 0 ? `in ${minutesText(diff)}` : `${minutesText(-diff)} ago`;
  }
  const wall = wallOf(ms, options.timeZone);
  const time = `${pad(wall.hour)}:${pad(wall.minute)}`;
  const date = `${String(wall.day)} ${MONTHS[wall.month - 1] ?? ''} ${String(wall.year)}`;
  if (style === 'time') return time;
  return style === 'date' ? date : `${date}, ${time}`;
}

/** `2026-10-25 21:30`: how `{now}` has always read. */
export function formatStamp(ms: number, timeZone: string): string {
  const wall = wallOf(ms, timeZone);
  return `${String(wall.year)}-${pad(wall.month)}-${pad(wall.day)} ${pad(wall.hour)}:${pad(wall.minute)}`;
}

/** The server's (or browser's) own zone. */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
