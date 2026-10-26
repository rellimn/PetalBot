import { describe, expect, it } from 'vitest';
import { formatTime, parseTimeInput, zonedToEpoch } from '../src/time.ts';

const BERLIN = 'Europe/Berlin';
/** 2026-10-25 21:00 in Berlin (CET, UTC+1, after the change back from summer time). */
const NOW = Date.UTC(2026, 9, 25, 20, 0);

describe('reading times', () => {
  it('reads HH:MM as the next such time', () => {
    expect(parseTimeInput('21:30', NOW, BERLIN)).toBe(Date.UTC(2026, 9, 25, 20, 30));
    expect(parseTimeInput('9:05', NOW, BERLIN)).toBe(Date.UTC(2026, 9, 26, 8, 5));
    expect(parseTimeInput('21:00', NOW, BERLIN)).toBe(NOW);
    expect(parseTimeInput('24:00', NOW, BERLIN)).toBeUndefined();
    expect(parseTimeInput('9:5', NOW, BERLIN)).toBeUndefined();
    expect(parseTimeInput('soon', NOW, BERLIN)).toBeUndefined();
  });

  it('reads dates, local and ISO', () => {
    expect(parseTimeInput('2026-10-30 18:00', NOW, BERLIN)).toBe(Date.UTC(2026, 9, 30, 17, 0));
    expect(parseTimeInput('2026-10-30T18:00', NOW, BERLIN)).toBe(Date.UTC(2026, 9, 30, 17, 0));
    expect(parseTimeInput('2026-10-30T18:00:00Z', NOW, BERLIN)).toBe(Date.UTC(2026, 9, 30, 18, 0));
    expect(parseTimeInput('2026-10-30T18:00+02:00', NOW, BERLIN)).toBe(
      Date.UTC(2026, 9, 30, 16, 0),
    );
    expect(parseTimeInput('2026-02-30 10:00', NOW, BERLIN)).toBeUndefined();
  });

  it('handles daylight-saving gaps and overlaps', () => {
    // 2027-03-28 02:30 doesn't exist in Berlin: the first valid instant after it is 03:00 CEST.
    expect(zonedToEpoch({ year: 2027, month: 3, day: 28, hour: 2, minute: 30 }, BERLIN)).toBe(
      Date.UTC(2027, 2, 28, 1, 0),
    );
    // 2026-10-25 02:30 exists twice: the earlier one is 02:30 CEST.
    expect(zonedToEpoch({ year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, BERLIN)).toBe(
      Date.UTC(2026, 9, 25, 0, 30),
    );
  });
});

describe('showing times', () => {
  it('formats times in a zone', () => {
    const at = Date.UTC(2026, 9, 25, 19, 30);
    const options = { timeZone: BERLIN, now: NOW };
    expect(formatTime(at, 'time', options)).toBe('20:30');
    expect(formatTime(at, 'date', options)).toBe('25 Oct 2026');
    expect(formatTime(at, 'datetime', options)).toBe('25 Oct 2026, 20:30');
    expect(formatTime(at, 'relative', options)).toBe('30m ago');
    expect(formatTime(NOW + 25 * 60_000, 'relative', options)).toBe('in 25m');
    expect(formatTime(NOW + 30_000, 'relative', options)).toBe('now');
  });
});
