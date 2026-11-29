import { describe, expect, it } from 'vitest';
import { BUILTIN_PROBLEMS, problemTemplate, problemValueText } from '../src/problems.ts';

describe('built-in problem texts', () => {
  it('every built-in default matches the table', () => {
    const defaults = Object.fromEntries(
      Object.entries(BUILTIN_PROBLEMS).map(([type, group]) => [
        type,
        Object.fromEntries(
          Object.entries(group.problems).map(([key, text]) => [key, text.template]),
        ),
      ]),
    );
    expect(defaults).toEqual({
      '': {
        missing: 'Missing <{argument}>.',
        tooManyWords: 'Too many words.',
        missingQuote: 'Missing closing ".',
        missingSub: 'Missing <{subcommands}>.',
        unknownSub: '"{word}" isn\'t one of {subcommands}.',
        unreadable: 'I can\'t read "{word}" right now.',
      },
      number: {
        notANumber: '"{word}" isn\'t a number.',
        notWhole: '"{word}" isn\'t a whole number.',
        tooSmall: '"{word}" is less than {min}.',
        tooLarge: '"{word}" is more than {max}.',
      },
      choice: { notAChoice: '"{word}" isn\'t one of {choices}.' },
      viewer: {
        notFound: "I can't find @{login} on {platform}.",
        unreachable: "I can't look up viewers on {platform} right now.",
      },
      time: { notATime: '"{word}" isn\'t a time.' },
      duration: { notADuration: '"{word}" isn\'t a duration.' },
    });
    expect(BUILTIN_PROBLEMS['']?.label).toBe('General');
  });

  it('picks the override, else the default, else unreadable', () => {
    const types = {
      'currency:amount': {
        tooMuch: { label: 'Too much', template: 'Only {balance}.', values: ['balance'] },
      },
    };
    const overrides = { number: { notANumber: 'Numbers only, {word}!' } };
    expect(
      problemTemplate({ type: 'number', key: 'notANumber', values: {} }, types, overrides),
    ).toEqual({
      template: 'Numbers only, {word}!',
      fallback: '"{word}" isn\'t a number.',
      known: true,
    });
    expect(
      problemTemplate({ type: 'currency:amount', key: 'tooMuch', values: {} }, types, {}),
    ).toEqual({
      template: 'Only {balance}.',
      fallback: 'Only {balance}.',
      known: true,
    });
    expect(
      problemTemplate({ type: 'currency:amount', key: 'nope', values: {} }, types, {}),
    ).toEqual({
      template: 'I can\'t read "{word}" right now.',
      fallback: 'I can\'t read "{word}" right now.',
      known: false,
    });
  });
});

describe('problemTemplate lookups', () => {
  it('problemTemplate ignores Object.prototype keys', () => {
    expect(problemTemplate({ type: 'number', key: 'constructor', values: {} }, {}, {}).known).toBe(
      false,
    );
    expect(problemTemplate({ type: 'toString', key: 'missing', values: {} }, {}, {}).known).toBe(
      false,
    );
    expect(
      problemTemplate({ type: 'number', key: 'notANumber', values: {} }, {}, { number: {} })
        .template,
    ).toBe('"{word}" isn\'t a number.');
  });
});

describe('problem values', () => {
  it('an object problem value renders as JSON', () => {
    expect(problemValueText({ a: 1 })).toBe('{"a":1}');
    expect(problemValueText(3)).toBe('3');
    expect(problemValueText('word')).toBe('word');
    expect(problemValueText({ long: 'x'.repeat(200) })).toHaveLength(100);
  });
});
