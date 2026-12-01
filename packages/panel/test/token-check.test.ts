import { describe, expect, it } from 'vitest';
import { checkTokenValue } from '../src/themes/token-check.ts';

/** A stand-in for CSS.supports (happy-dom accepts everything). */
const supports = (property: string, value: string): boolean => {
  if (property === 'color')
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) || value.startsWith('rgb(');
  if (property === 'width') return /^\d+(px|rem|em)$/.test(value);
  if (property === 'font-family') return !/^\d/.test(value);
  return false;
};

describe('checkTokenValue', () => {
  it('color accepts #f49ac1 and rgb()', () => {
    expect(checkTokenValue('color', '#f49ac1', supports)).toBeUndefined();
    expect(checkTokenValue('color', 'rgb(1, 2, 3)', supports)).toBeUndefined();
  });

  it('color rejects #ff88a', () => {
    expect(checkTokenValue('color', '#ff88a', supports)).toBe('Enter a color, like #f49ac1');
  });

  it('size rejects 12', () => {
    expect(checkTokenValue('size', '12', supports)).toBe('Enter a size, like 12px');
    expect(checkTokenValue('size', '12px', supports)).toBeUndefined();
  });

  it('font accepts "Figtree", sans-serif', () => {
    expect(checkTokenValue('font', '"Figtree", sans-serif', supports)).toBeUndefined();
    expect(checkTokenValue('font', '12px', supports)).toBe('Enter a font name');
  });

  it('other only rejects empty', () => {
    expect(checkTokenValue('other', 'anything at all', supports)).toBeUndefined();
    expect(checkTokenValue('other', ' ', supports)).toBe('Enter a value');
  });

  it('empty is Enter a value', () => {
    for (const kind of ['color', 'size', 'font', 'other'] as const) {
      expect(checkTokenValue(kind, '', supports)).toBe('Enter a value');
    }
  });

  it('refuses ; { and } for every kind, as the server does', () => {
    for (const kind of ['color', 'size', 'font', 'other'] as const) {
      expect(checkTokenValue(kind, '1.4;', supports)).toBe('A value cannot contain ; { or }');
    }
  });
});
