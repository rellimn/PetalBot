/**
 * What's wrong with a command's arguments, per argument and field, worded as fixes. The panel
 * shows them by the fields; the server's schema refuses the same list, so the two never differ.
 * Defaults are parsed the way a viewer's words are (viewers and plugin types only as one word:
 * those need lookups and are checked when the command runs).
 */
import { parseBuiltin } from './args.ts';
import type { ArgSpec } from './model.ts';

export const MAX_ARGS = 10;
const NAME = /^[a-z][a-zA-Z0-9]{0,29}$/;

export type ArgField = 'name' | 'type' | 'required' | 'default' | 'values' | 'min' | 'max';

export interface ArgProblem {
  readonly index: number;
  readonly field: ArgField;
  readonly message: string;
}

/** The messages of a default that doesn't parse, by the parser's problem key. */
function defaultMessage(key: string, arg: ArgSpec): string {
  switch (key) {
    case 'notANumber':
      return 'Enter a number';
    case 'notWhole':
      return 'Enter a whole number';
    case 'tooSmall':
      return `Enter at least the min (${String(arg.min)})`;
    case 'tooLarge':
      return `Enter at most the max (${String(arg.max)})`;
    case 'notAChoice':
      return `Use one of: ${(arg.values ?? []).join(', ')}`;
    case 'notATime':
      return 'Enter a time, e.g. 20:00';
    case 'notADuration':
      return 'Enter a duration, e.g. 5m or 1h30m';
    default:
      return "This default doesn't fit the type";
  }
}

function defaultProblem(arg: ArgSpec): string | undefined {
  if (arg.default === undefined) return undefined;
  if (arg.required) return 'Only optional arguments have a default';
  if (arg.default.length > 200) return 'At most 200 characters';
  const oneWord = !/\s/.test(arg.default.trim());
  if (arg.type === 'word' && !oneWord) return 'One word only';
  if (arg.type === 'rest') return undefined;
  const parsed = parseBuiltin(arg, arg.default.trim(), Date.now(), 'UTC');
  if (parsed === undefined) return oneWord ? undefined : 'One name only';
  return parsed.ok ? undefined : defaultMessage(parsed.problem.key, arg);
}

function valuesProblem(arg: ArgSpec): string | undefined {
  if (arg.type !== 'choice') return undefined;
  const values = arg.values ?? [];
  if (values.length === 0) return 'Enter at least one word';
  if (values.length > 20) return 'At most 20 words';
  if (values.some((value) => value.length > 30)) return 'Words have at most 30 characters';
  if (new Set(values).size !== values.length) return 'Each word only once';
  return undefined;
}

/** Min or max typed as something that isn't a number (the panel keeps it as NaN). */
function boundTextProblem(arg: ArgSpec, key: 'min' | 'max'): string | undefined {
  return arg.type === 'number' && Number.isNaN(arg[key]) ? 'Enter a number' : undefined;
}

function boundsProblem(arg: ArgSpec): string | undefined {
  if (arg.type !== 'number') return undefined;
  if (Number.isNaN(arg.max)) return 'Enter a number';
  if (arg.min === undefined || arg.max === undefined || Number.isNaN(arg.min)) return undefined;
  if (arg.min > arg.max) return `Enter at least the min (${String(arg.min)})`;
  if (arg.integer === true && Math.ceil(arg.min) > Math.floor(arg.max)) {
    return 'No whole number fits between the min and the max';
  }
  return undefined;
}

export function argProblems(args: readonly ArgSpec[]): ArgProblem[] {
  const problems: ArgProblem[] = [];
  const names = new Set<string>();
  let optionalSeen = false;
  args.forEach((arg, index) => {
    const add = (field: ArgField, message: string | undefined) => {
      if (message !== undefined) problems.push({ index, field, message });
    };
    if (index >= MAX_ARGS) add('name', `At most ${String(MAX_ARGS)} arguments`);
    else if (arg.name === '') add('name', 'Enter a name');
    else if (!NAME.test(arg.name)) {
      add('name', 'Start with a lowercase letter; letters and digits only');
    } else if (names.has(arg.name)) add('name', 'Another argument has this name');
    names.add(arg.name);
    if (arg.required && optionalSeen) {
      add('required', 'Make it optional: it comes after an optional argument');
    }
    if (!arg.required) optionalSeen = true;
    if (arg.type === 'rest' && index !== args.length - 1) {
      add('type', 'Only the last argument can be Rest of the message');
    }
    add('values', valuesProblem(arg));
    add('min', boundTextProblem(arg, 'min'));
    add('max', boundsProblem(arg));
    add('default', defaultProblem(arg));
  });
  return problems;
}
