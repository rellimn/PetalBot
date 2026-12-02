import { describe, expect, it } from 'vitest';
import { formatDiagnostic, formatExact, formatWhen } from '../src/time.ts';

const now = new Date(2026, 10, 20, 12, 0).getTime();
const options = { now, locale: 'en-GB' };

describe('formatWhen', () => {
  it('just now within a minute either way', () => {
    expect(formatWhen(now, options)).toBe('just now');
    expect(formatWhen(now - 59_000, options)).toBe('just now');
    expect(formatWhen(now + 30_000, options)).toBe('just now');
  });

  it('future times: minutes and hours ahead, then the date', () => {
    expect(formatWhen(now + 5 * 60_000, options)).toBe('in 5 min');
    expect(formatWhen(now + 3 * 3_600_000, options)).toBe('in 3 h');
    expect(formatWhen(now + 2 * 86_400_000, options)).toBe('22 Nov, 12:00');
  });

  it('minutes and hours ago', () => {
    expect(formatWhen(now - 60_000, options)).toBe('1 min ago');
    expect(formatWhen(now - 5 * 60_000, options)).toBe('5 min ago');
    expect(formatWhen(now - 59 * 60_000 - 59_000, options)).toBe('59 min ago');
    expect(formatWhen(now - 3_600_000, options)).toBe('1 h ago');
    expect(formatWhen(now - 3 * 3_600_000, options)).toBe('3 h ago');
    expect(formatWhen(now - 23 * 3_600_000 - 59 * 60_000, options)).toBe('23 h ago');
  });

  it('older: date and time', () => {
    expect(formatWhen(new Date(2026, 10, 18, 21, 14).getTime(), options)).toBe('18 Nov, 21:14');
  });

  it('adds the year when it differs', () => {
    expect(formatWhen(new Date(2025, 10, 18, 21, 14).getTime(), options)).toBe(
      '18 Nov 2025, 21:14',
    );
  });
});

describe('formatDiagnostic', () => {
  it('diagnostic today without a date', () => {
    expect(formatDiagnostic(new Date(2026, 10, 20, 11, 32, 5, 120).getTime(), options)).toBe(
      '11:32:05.120',
    );
  });

  it('diagnostic other days with the date', () => {
    expect(formatDiagnostic(new Date(2026, 10, 19, 23, 59, 58, 4).getTime(), options)).toBe(
      '19 Nov 23:59:58.004',
    );
  });

  it('diagnostic in another year with the year', () => {
    const text = formatDiagnostic(new Date(2025, 10, 19, 11, 32, 5, 120).getTime(), options);
    expect(text).toContain('2025');
    expect(text.endsWith('11:32:05.120')).toBe(true);
  });
});

describe('formatExact', () => {
  it('exact date and time with seconds', () => {
    expect(formatExact(new Date(2026, 10, 18, 21, 14, 9).getTime(), { locale: 'en-GB' })).toBe(
      '18 Nov 2026, 21:14:09',
    );
  });
});
