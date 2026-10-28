import { describe, expect, it } from 'vitest';
import type { Viewer } from '@petalbot/sdk';
import {
  parseArgs,
  parseDuration,
  subcommandProblem,
  usageLine,
  type ArgDeps,
} from '../src/args.ts';
import type { ArgSpec } from '../src/model.ts';
import { tokenize } from '../src/tokenize.ts';

const robin: Viewer = {
  id: 'u1',
  login: 'robin',
  displayName: 'Robin',
  platform: 'twitch',
  connection: 'twitch:robin',
};
const NOW = Date.UTC(2026, 9, 25, 12, 0);
const deps: ArgDeps = {
  findViewer: (name) =>
    Promise.resolve(
      name.replace(/^@/, '').toLowerCase() === 'robin'
        ? { ok: true as const, viewer: robin }
        : {
            ok: false as const,
            problem: {
              type: 'viewer',
              key: 'notFound',
              values: { login: name.replace(/^@/, ''), platform: 'Twitch' },
            },
          },
    ),
  pluginType: (type, word) =>
    Promise.resolve(
      word === 'lots'
        ? {
            ok: false as const,
            problem: { type, key: 'tooMuch', values: { word, balance: 40 } },
          }
        : { ok: true as const, value: `${type}=${word}` },
    ),
  timeZone: 'UTC',
  now: NOW,
};
const arg = (name: string, type: string, more: Partial<ArgSpec> = {}): ArgSpec => ({
  name,
  type,
  required: true,
  ...more,
});
const parse = async (args: readonly ArgSpec[], text: string) => {
  const words = tokenize(text);
  if (!words.ok) throw new Error(words.problem.key);
  return await parseArgs(args, text, words.words, deps);
};
const value = async (spec: ArgSpec, text: string) => await parse([spec], text);

describe('parseArgs', () => {
  it('parses numbers', async () => {
    const n = arg('n', 'number');
    await expect(value(n, '5')).resolves.toEqual({ ok: true, values: { n: 5 } });
    await expect(value(n, '-2')).resolves.toEqual({ ok: true, values: { n: -2 } });
    await expect(value(n, '1.5')).resolves.toEqual({ ok: true, values: { n: 1.5 } });
    await expect(value(n, 'abc')).resolves.toEqual({
      ok: false,
      problem: { type: 'number', key: 'notANumber', values: { word: 'abc' } },
    });
    await expect(value({ ...n, integer: true }, '1.5')).resolves.toEqual({
      ok: false,
      problem: { type: 'number', key: 'notWhole', values: { word: '1.5' } },
    });
    await expect(value({ ...n, min: 1, max: 10 }, '0')).resolves.toEqual({
      ok: false,
      problem: { type: 'number', key: 'tooSmall', values: { word: '0', min: 1 } },
    });
    await expect(value({ ...n, min: 1, max: 10 }, '11')).resolves.toEqual({
      ok: false,
      problem: { type: 'number', key: 'tooLarge', values: { word: '11', max: 10 } },
    });
  });

  it('parses choices case-insensitively', async () => {
    const lights = arg('state', 'choice', { values: ['on', 'off'] });
    await expect(value(lights, 'ON')).resolves.toEqual({ ok: true, values: { state: 'on' } });
    await expect(value(lights, 'maybe')).resolves.toEqual({
      ok: false,
      problem: {
        type: 'choice',
        key: 'notAChoice',
        values: { word: 'maybe', choices: 'on, off' },
      },
    });
  });

  it('looks viewers up', async () => {
    const user = arg('user', 'viewer');
    await expect(value(user, '@Robin')).resolves.toEqual({ ok: true, values: { user: robin } });
    await expect(value(user, '@typo')).resolves.toEqual({
      ok: false,
      problem: {
        type: 'viewer',
        key: 'notFound',
        values: { login: 'typo', platform: 'Twitch' },
      },
    });
  });

  it('parses times in the zone and durations', async () => {
    await expect(value(arg('at', 'time'), '21:30')).resolves.toEqual({
      ok: true,
      values: { at: Date.UTC(2026, 9, 25, 21, 30) },
    });
    await expect(value(arg('at', 'time'), 'soon')).resolves.toEqual({
      ok: false,
      problem: { type: 'time', key: 'notATime', values: { word: 'soon' } },
    });
    await expect(value(arg('d', 'duration'), '1h30m')).resolves.toEqual({
      ok: true,
      values: { d: 5400 },
    });
    await expect(value(arg('d', 'duration'), '5x')).resolves.toEqual({
      ok: false,
      problem: { type: 'duration', key: 'notADuration', values: { word: '5x' } },
    });
  });

  it('takes the rest as typed', async () => {
    await expect(
      parse([arg('who', 'word'), arg('text', 'rest')], 'me "Chill"  stream'),
    ).resolves.toEqual({ ok: true, values: { who: 'me', text: '"Chill"  stream' } });
  });

  it('fills defaults and leaves optional ones out', async () => {
    const count = arg('count', 'number', { required: false, default: '1' });
    await expect(value(count, '')).resolves.toEqual({ ok: true, values: { count: 1 } });
    await expect(value(count, '4')).resolves.toEqual({ ok: true, values: { count: 4 } });
    await expect(value(arg('x', 'word', { required: false }), '')).resolves.toEqual({
      ok: true,
      values: {},
    });
  });

  it('reports missing and extra words', async () => {
    await expect(value(arg('user', 'viewer'), '')).resolves.toEqual({
      ok: false,
      problem: { type: '', key: 'missing', values: { argument: 'user' } },
    });
    await expect(value(arg('w', 'word'), 'a b')).resolves.toEqual({
      ok: false,
      problem: { type: '', key: 'tooManyWords', values: {} },
    });
  });

  it('delegates plugin types with the word', async () => {
    const amount = arg('amount', 'currency:amount');
    await expect(value(amount, '"5 k"')).resolves.toEqual({
      ok: true,
      values: { amount: 'currency:amount=5 k' },
    });
    await expect(value(amount, 'lots')).resolves.toEqual({
      ok: false,
      problem: {
        type: 'currency:amount',
        key: 'tooMuch',
        values: { word: 'lots', balance: 40 },
      },
    });
  });
});

describe('parseDuration', () => {
  it('reads h, m and s in order', () => {
    expect(parseDuration('90s')).toBe(90);
    expect(parseDuration('5m')).toBe(300);
    expect(parseDuration('2h')).toBe(7200);
    expect(parseDuration('1H30M')).toBe(5400);
    expect(parseDuration('1m1h')).toBeUndefined();
    expect(parseDuration('')).toBeUndefined();
    expect(parseDuration('5')).toBeUndefined();
  });
});

describe('usageLine', () => {
  const none = () => undefined;
  it('builds usage lines', () => {
    expect(usageLine('so', null, [arg('user', 'viewer')], none)).toBe('!so @user');
    expect(usageLine('squeak', null, [arg('count', 'number', { required: false })], none)).toBe(
      '!squeak [count]',
    );
    expect(usageLine('title', null, [arg('text', 'rest')], none)).toBe('!title <text...>');
    expect(
      usageLine('lights', null, [arg('state', 'choice', { values: ['on', 'off'] })], none),
    ).toBe('!lights on|off');
    expect(
      usageLine(
        'lights',
        null,
        [arg('state', 'choice', { values: ['on', 'off'], required: false })],
        none,
      ),
    ).toBe('!lights [on|off]');
    expect(
      usageLine(
        'points',
        'add',
        [arg('user', 'viewer'), arg('amount', 'currency:amount')],
        (type) => (type === 'currency:amount' ? '<amount>' : undefined),
      ),
    ).toBe('!points add @user <amount>');
    expect(usageLine('hi', null, [arg('target', 'viewer')], none)).toBe('!hi <target>');
  });

  it('explains a missing or unknown subcommand', () => {
    expect(subcommandProblem('points', ['add', 'set'], undefined)).toEqual({
      problem: { type: '', key: 'missingSub', values: { subcommands: 'add|set' } },
      usage: '!points [add|set] ...',
    });
    expect(subcommandProblem('points', ['add', 'set'], 'give')).toEqual({
      problem: {
        type: '',
        key: 'unknownSub',
        values: { word: 'give', subcommands: 'add, set' },
      },
      usage: '!points [add|set] ...',
    });
  });
});
