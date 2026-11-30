import { parseTimeInput } from '@petalbot/flows';
import type { Viewer } from '@petalbot/sdk';
import type { ArgSpec } from './model.ts';
import type { Problem } from './problems.ts';
import { restFrom, type Word } from './tokenize.ts';

/** What parsing needs from outside: lookups, plugin types and the clock. */
export interface ArgDeps {
  findViewer(name: string): Promise<{ ok: true; viewer: Viewer } | { ok: false; problem: Problem }>;
  pluginType(
    type: string,
    word: string,
  ): Promise<{ ok: true; value: unknown } | { ok: false; problem: Problem }>;
  readonly timeZone: string;
  readonly now: number;
}

export type Parsed =
  | { readonly ok: true; readonly values: Record<string, unknown> }
  | { readonly ok: false; readonly problem: Problem };

export type One = { ok: true; value: unknown } | { ok: false; problem: Problem };

const NUMBER = /^-?\d+(\.\d+)?$/;

/** Viewer text in replies stays short: the bot never repeats a whole typed sentence. */
export const shortened = (text: string): string =>
  text.length > 25 ? `${text.slice(0, 25)}...` : text;
const DURATION = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i;

/** `90s`, `5m`, `1h30m`, `2h` in seconds: units h, m, s in that order, each once. */
export function parseDuration(text: string): number | undefined {
  const match = DURATION.exec(text.trim());
  if (match === null || text.trim() === '') return undefined;
  const [, hours = '0', minutes = '0', seconds = '0'] = match;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/**
 * Parses a word for the built-in types that need no lookup (all but viewers and plugin types,
 * which give undefined). Also checks argument defaults when a command is saved.
 */
export function parseBuiltin(
  arg: ArgSpec,
  word: string,
  now: number,
  timeZone: string,
): One | undefined {
  const short = shortened(word);
  const fail = (key: string, values: Record<string, unknown> = {}): One => ({
    ok: false,
    problem: { type: arg.type, key, values: { word: short, ...values } },
  });
  switch (arg.type) {
    case 'word':
    case 'rest':
      return { ok: true, value: word };
    case 'number': {
      if (!NUMBER.test(word)) return fail('notANumber');
      const value = Number(word);
      if (arg.integer === true && !Number.isInteger(value)) return fail('notWhole');
      if (arg.min !== undefined && value < arg.min) return fail('tooSmall', { min: arg.min });
      if (arg.max !== undefined && value > arg.max) return fail('tooLarge', { max: arg.max });
      return { ok: true, value };
    }
    case 'choice': {
      const values = arg.values ?? [];
      const lower = word.toLowerCase();
      return values.includes(lower)
        ? { ok: true, value: lower }
        : fail('notAChoice', { choices: values.join(', ') });
    }
    case 'time': {
      const at = parseTimeInput(word, now, timeZone);
      return at === undefined ? fail('notATime') : { ok: true, value: at };
    }
    case 'duration': {
      const seconds = parseDuration(word);
      return seconds === undefined ? fail('notADuration') : { ok: true, value: seconds };
    }
    default:
      return undefined;
  }
}

async function parseOne(arg: ArgSpec, word: string, deps: ArgDeps): Promise<One> {
  const builtin = parseBuiltin(arg, word, deps.now, deps.timeZone);
  if (builtin !== undefined) return builtin;
  if (arg.type === 'viewer') {
    const found = await deps.findViewer(word);
    return found.ok ? { ok: true, value: found.viewer } : found;
  }
  return await deps.pluginType(arg.type, word);
}

/**
 * Parses the words after a command's name against its arguments. A missing optional argument
 * takes its default (parsed like typed text) or stays out of the values.
 */
export async function parseArgs(
  args: readonly ArgSpec[],
  text: string,
  words: readonly Word[],
  deps: ArgDeps,
): Promise<Parsed> {
  const values: Record<string, unknown> = {};
  for (const [index, arg] of args.entries()) {
    const word = words[index];
    let typed: string;
    if (word === undefined) {
      if (arg.required) {
        return { ok: false, problem: { type: '', key: 'missing', values: { argument: arg.name } } };
      }
      if (arg.default === undefined) continue;
      typed = arg.default;
    } else {
      typed = arg.type === 'rest' ? restFrom(text, word) : word.text;
    }
    const parsed = await parseOne(arg, typed, deps);
    if (!parsed.ok) return parsed;
    values[arg.name] = parsed.value;
  }
  const last = args.at(-1);
  if (words.length > args.length && last?.type !== 'rest') {
    return { ok: false, problem: { type: '', key: 'tooManyWords', values: {} } };
  }
  return { ok: true, values };
}

function placeholder(arg: ArgSpec, placeholders: (type: string) => string | undefined): string {
  const wrap = (inner: string) => (arg.required ? inner : `[${inner}]`);
  switch (arg.type) {
    case 'choice':
      return wrap((arg.values ?? []).join('|'));
    case 'rest':
      return arg.required ? `<${arg.name}...>` : `[${arg.name}...]`;
    case 'viewer':
      if (arg.name === 'user') return wrap('@user');
      break;
    default: {
      const own = placeholders(arg.type);
      if (own !== undefined) {
        const bare = own.replace(/^<(.*)>$/, '$1');
        return arg.required ? own : `[${bare}]`;
      }
    }
  }
  return arg.required ? `<${arg.name}>` : `[${arg.name}]`;
}

/** `!so @user`, `!squeak [count]`, `!title <text...>`, `!lights on|off`. */
export function usageLine(
  name: string,
  sub: string | null,
  args: readonly ArgSpec[],
  placeholders: (type: string) => string | undefined,
): string {
  return [
    `!${name}`,
    ...(sub === null ? [] : [sub]),
    ...args.map((a) => placeholder(a, placeholders)),
  ].join(' ');
}

/** The problem and usage when a command has no root entry and no subcommand was named. */
export function subcommandProblem(
  name: string,
  subs: readonly string[],
  typed: string | undefined,
): { problem: Problem; usage: string } {
  return {
    problem:
      typed === undefined
        ? { type: '', key: 'missingSub', values: { subcommands: subs.join('|') } }
        : {
            type: '',
            key: 'unknownSub',
            values: { word: shortened(typed), subcommands: subs.join(', ') },
          },
    usage: `!${name} [${subs.join('|')}] ...`,
  };
}
