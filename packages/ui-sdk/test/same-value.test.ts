import { describe, expect, it } from 'vitest';
import { sameValue } from '../src/same-value.ts';

describe('sameValue', () => {
  it('ignores the order of object keys', () => {
    expect(sameValue({ min: 2, max: 9 }, { max: 9, min: 2 })).toBe(true);
    expect(
      sameValue(
        { args: [{ name: 'a', min: 1, max: 2 }] },
        { args: [{ max: 2, name: 'a', min: 1 }] },
      ),
    ).toBe(true);
  });

  it('tells different values apart', () => {
    expect(sameValue({ min: 2 }, { min: 3 })).toBe(false);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
    expect(sameValue({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameValue(null, {})).toBe(false);
    expect(sameValue(Number.NaN, Number.NaN)).toBe(true);
  });
});
