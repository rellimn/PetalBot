import { describe, expect, it } from 'vitest';
import { argProblems } from '../src/argcheck.ts';
import type { ArgSpec } from '../src/model.ts';

const arg = (spec: Partial<ArgSpec> & Pick<ArgSpec, 'name'>): ArgSpec => ({
  type: 'word',
  required: true,
  ...spec,
});
const problems = (args: ArgSpec[]) =>
  argProblems(args).map(({ index, field, message }) => `${String(index)} ${field}: ${message}`);

describe('argument checks', () => {
  it('accepts a valid list', () => {
    expect(
      problems([
        arg({ name: 'user', type: 'viewer' }),
        arg({ name: 'amount', type: 'number', integer: true, min: 1, max: 10 }),
        arg({
          name: 'mode',
          type: 'choice',
          values: ['on', 'off'],
          required: false,
          default: 'on',
        }),
        arg({ name: 'reason', type: 'rest', required: false, default: 'no reason given' }),
      ]),
    ).toEqual([]);
  });

  it('checks names', () => {
    expect(problems([arg({ name: '' })])).toEqual(['0 name: Enter a name']);
    expect(problems([arg({ name: 'Amount' })])).toEqual([
      '0 name: Start with a lowercase letter; letters and digits only',
    ]);
    expect(problems([arg({ name: 'my_arg' })])).toEqual([
      '0 name: Start with a lowercase letter; letters and digits only',
    ]);
    expect(problems([arg({ name: 'a' }), arg({ name: 'a' })])).toEqual([
      '1 name: Another argument has this name',
    ]);
  });

  it('wants optional arguments last, also when the first one is optional', () => {
    expect(problems([arg({ name: 'a', required: false }), arg({ name: 'b' })])).toEqual([
      '1 required: Make it optional: it comes after an optional argument',
    ]);
  });

  it('wants Rest of the message last', () => {
    expect(problems([arg({ name: 'a', type: 'rest' }), arg({ name: 'b' })])).toEqual([
      '0 type: Only the last argument can be Rest of the message',
    ]);
  });

  it('checks choice words', () => {
    expect(problems([arg({ name: 'a', type: 'choice' })])).toEqual([
      '0 values: Enter at least one word',
    ]);
    expect(problems([arg({ name: 'a', type: 'choice', values: ['on', 'on'] })])).toEqual([
      '0 values: Each word only once',
    ]);
    expect(problems([arg({ name: 'a', type: 'choice', values: ['x'.repeat(31)] })])).toEqual([
      '0 values: Words have at most 30 characters',
    ]);
    const many = Array.from({ length: 21 }, (_, at) => `w${String(at)}`);
    expect(problems([arg({ name: 'a', type: 'choice', values: many })])).toEqual([
      '0 values: At most 20 words',
    ]);
  });

  it('checks number bounds', () => {
    expect(problems([arg({ name: 'a', type: 'number', min: 5, max: 1 })])).toEqual([
      '0 max: Enter at least the min (5)',
    ]);
    expect(
      problems([arg({ name: 'a', type: 'number', integer: true, min: 1.2, max: 1.8 })]),
    ).toEqual(['0 max: No whole number fits between the min and the max']);
  });

  it('checks a default against its type', () => {
    const optional = (spec: Partial<ArgSpec>) => [arg({ name: 'a', required: false, ...spec })];
    expect(problems(optional({ type: 'number', default: 'lots' }))).toEqual([
      '0 default: Enter a number',
    ]);
    expect(problems(optional({ type: 'number', integer: true, default: '1.5' }))).toEqual([
      '0 default: Enter a whole number',
    ]);
    expect(problems(optional({ type: 'number', min: 2, default: '1' }))).toEqual([
      '0 default: Enter at least the min (2)',
    ]);
    expect(problems(optional({ type: 'number', max: 2, default: '3' }))).toEqual([
      '0 default: Enter at most the max (2)',
    ]);
    expect(problems(optional({ type: 'choice', values: ['on', 'off'], default: 'maybe' }))).toEqual(
      ['0 default: Use one of: on, off'],
    );
    expect(problems(optional({ type: 'duration', default: 'soon' }))).toEqual([
      '0 default: Enter a duration, e.g. 5m or 1h30m',
    ]);
    expect(problems(optional({ type: 'time', default: 'later' }))).toEqual([
      '0 default: Enter a time, e.g. 20:00',
    ]);
    expect(problems(optional({ type: 'word', default: 'two words' }))).toEqual([
      '0 default: One word only',
    ]);
    expect(problems(optional({ type: 'viewer', default: '@robin kim' }))).toEqual([
      '0 default: One name only',
    ]);
    expect(problems(optional({ type: 'rest', default: 'x'.repeat(201) }))).toEqual([
      '0 default: At most 200 characters',
    ]);
    // Plugin types are checked when the command runs.
    expect(problems(optional({ type: 'currency:amount', default: 'anything' }))).toEqual([]);
  });

  it('refuses a default on a required argument', () => {
    expect(problems([arg({ name: 'a', default: 'x' })])).toEqual([
      '0 default: Only optional arguments have a default',
    ]);
  });

  it('allows at most 10 arguments', () => {
    const eleven = Array.from({ length: 11 }, (_, at) => arg({ name: `a${String(at)}` }));
    expect(problems(eleven)).toEqual(['10 name: At most 10 arguments']);
  });

  it('asks for numbers in min and max', () => {
    expect(problems([arg({ name: 'a', type: 'number', min: Number.NaN })])).toEqual([
      '0 min: Enter a number',
    ]);
    expect(problems([arg({ name: 'a', type: 'number', max: Number.NaN })])).toEqual([
      '0 max: Enter a number',
    ]);
  });
});
