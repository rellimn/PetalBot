import { describe, expect, it } from 'vitest';
import { addEntries } from '../src/components/entries.ts';

const tags = { separator: /[,\n]/, prefix: '!' };

describe('entries', () => {
  it('trims, strips the prefix, de-duplicates and drops empties', () => {
    expect(addEntries([], ' !lurk ,LURK,, so ', tags)).toEqual(['lurk', 'so']);
    expect(addEntries(['so'], 'SO', tags)).toEqual(['so']);
  });

  it('keeps the current order and appends new entries', () => {
    expect(addEntries(['b', 'a'], 'c\nA', { separator: /\n/ })).toEqual(['b', 'a', 'c']);
  });

  it('keeps a prefix inside an entry and returns a fresh array', () => {
    const current = ['x'];
    const next = addEntries(current, 'a!b', tags);
    expect(next).toEqual(['x', 'a!b']);
    expect(next).not.toBe(current);
  });
});
