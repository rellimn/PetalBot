import { describe, expect, it } from 'vitest';
import { restFrom, tokenize } from '../src/tokenize.ts';

const words = (text: string) => {
  const result = tokenize(text);
  if (!result.ok) throw new Error(result.problem.key);
  return result.words.map((word) => word.text);
};

describe('tokenize', () => {
  it('splits on whitespace', () => {
    expect(words('!so @robin')).toEqual(['!so', '@robin']);
    expect(words('  a   b\tc  ')).toEqual(['a', 'b', 'c']);
    expect(words('')).toEqual([]);
  });

  it('keeps quoted words together', () => {
    expect(words('"two words" x')).toEqual(['two words', 'x']);
    expect(words('say "a \\"b\\" c"')).toEqual(['say', 'a "b" c']);
    expect(words('""')).toEqual(['']);
  });

  it('marks quoted words and their positions', () => {
    const result = tokenize('a "b c" d');
    expect(result).toEqual({
      ok: true,
      words: [
        { text: 'a', start: 0, end: 1, quoted: false },
        { text: 'b c', start: 2, end: 7, quoted: true },
        { text: 'd', start: 8, end: 9, quoted: false },
      ],
    });
  });

  it('reports an unclosed quote', () => {
    expect(tokenize('"open')).toEqual({
      ok: false,
      problem: { type: '', key: 'missingQuote', values: {} },
    });
  });

  it('takes the rest as typed', () => {
    const text = 'x "Chill"  stream ';
    const result = tokenize(text);
    if (!result.ok) throw new Error(result.problem.key);
    const second = result.words[1];
    if (second === undefined) throw new Error('no word');
    expect(restFrom(text, second)).toBe('"Chill"  stream');
  });
});
