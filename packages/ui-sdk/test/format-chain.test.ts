import { describe, expect, it } from 'vitest';
import type { Format } from '@petalbot/flows';
import {
  addableFormats,
  callArgs,
  chainResults,
  fallbackOf,
  fittingFormats,
  formatsOf,
  includeNumber,
  moveFormat,
  newFormat,
  replaceBase,
  withCallArgs,
  withFallback,
  withFormats,
} from '../src/values/format-chain.ts';

const f = (name: Format['name'], ...args: (string | number)[]): Format => ({
  name,
  args: args.map((value) => ({ kind: 'literal', value })),
});

describe('format chain', () => {
  it('reads and writes the formats of an expression', () => {
    const source = 'viewers.balance viewer=user ?? 0 | number';
    expect(formatsOf(source)).toEqual([f('number')]);
    expect(withFormats(source, [f('count', 'hug', 'hugs'), f('upper')])).toBe(
      "viewers.balance viewer=user ?? 0 | count 'hug' 'hugs' | upper",
    );
    expect(formatsOf('a |')).toEqual([]);
    expect(withFormats('a |', [f('upper')])).toBe('a |');
  });

  it('moves a format up and down, not past the ends', () => {
    const chain = [f('number'), f('upper')];
    expect(moveFormat(chain, 1, -1)).toEqual([f('upper'), f('number')]);
    expect(moveFormat(chain, 0, -1)).toEqual(chain);
  });

  it('shows the text after each format', () => {
    expect(
      chainResults(1234, { kind: 'number', integer: true }, [f('number'), f('upper')]),
    ).toEqual(['1,234', '1,234']);
    expect(
      chainResults(12, { kind: 'number', integer: true }, [f('count', 'hug', 'hugs')]),
    ).toEqual(['12 hugs']);
  });

  it('offers what fits the end of the chain', () => {
    expect(addableFormats({ kind: 'number', integer: true }, [])).toEqual([
      'number',
      'duration',
      'count',
      'plural',
    ]);
    expect(addableFormats({ kind: 'number', integer: true }, [f('number')])).toEqual([
      'upper',
      'lower',
    ]);
    expect(addableFormats(undefined, [])).toEqual([]);
  });

  it('keeps the formats that still fit a new type', () => {
    expect(fittingFormats({ kind: 'text' }, [f('upper'), f('lower')])).toEqual([
      f('upper'),
      f('lower'),
    ]);
    expect(fittingFormats({ kind: 'text' }, [f('number'), f('upper')])).toEqual([]);
  });

  it('starts word formats with editable words', () => {
    expect(newFormat('count')).toEqual(f('count', 'item', 'items'));
    expect(newFormat('upper')).toEqual(f('upper'));
  });
});

describe('fallback', () => {
  it('reads, sets and clears it', () => {
    expect(fallbackOf("x ?? 'none' | upper")).toBe('none');
    expect(withFallback('x | upper', 'none')).toBe("x ?? 'none' | upper");
    expect(withFallback("x ?? 'none'", undefined)).toBe('x');
    expect(fallbackOf('x')).toBeUndefined();
  });
});

describe('replaceBase', () => {
  it('takes the new value and keeps the fallback and the formats that fit', () => {
    expect(replaceBase("user.login ?? 'x' | upper", 'user.displayName', { kind: 'text' })).toBe(
      "user.displayName ?? 'x' | upper",
    );
    expect(replaceBase('count | number', 'user.login', { kind: 'text' })).toBe('user.login');
  });
});

describe('includeNumber', () => {
  const apply = (text: string, at: number) => {
    const change = includeNumber(text, at);
    return change && text.slice(0, change.from) + change.insert + text.slice(change.to);
  };

  it('turns {x} {x | plural} into one count value', () => {
    expect(apply("{x} {x | plural 'hug' 'hugs'}!", 4)).toBe("{x | count 'hug' 'hugs'}!");
  });

  it('needs the same value right before it', () => {
    expect(includeNumber("{y} {x | plural 'a' 'b'}", 4)).toBeUndefined();
    expect(includeNumber("{x}{x | plural 'a' 'b'}", 3)).toBeUndefined();
    expect(includeNumber("{x | number} {x | plural 'a' 'b'}", 13)).toBeUndefined();
    expect(includeNumber('{x} {x | upper}', 4)).toBeUndefined();
  });
});

describe('function arguments', () => {
  it('reads the arguments of random and pick', () => {
    expect(callArgs('random 1 6 | number')).toEqual({ fn: 'random', from: 1, to: 6 });
    expect(callArgs("pick 'a' 'b'")).toEqual({ fn: 'pick', texts: ['a', 'b'] });
    expect(callArgs('now')).toBeUndefined();
    expect(callArgs('user')).toBeUndefined();
  });

  it('writes new arguments and keeps the formats', () => {
    expect(withCallArgs('random 1 6 | number', [1, 20])).toBe('random 1 20 | number');
    expect(withCallArgs("pick 'a' | upper", ['x', "it's"])).toBe("pick 'x' 'it\\'s' | upper");
    expect(withCallArgs('user', ['x'])).toBe('user');
  });
});
