/**
 * Argument problems: what a viewer is told when a word doesn't fit an argument. Every problem is
 * a key with a default template; the user may change the texts per argument type (stored in KV
 * `problemTexts`), so no problem text is fixed in code.
 */
import type { ProblemText } from './model.ts';

/** A problem as parsing reports it: the argument type (`''` for the parser), key and values. */
export interface Problem {
  readonly type: string;
  readonly key: string;
  readonly values: Readonly<Record<string, unknown>>;
}

/** Overrides per type and key, as stored. */
export type ProblemOverrides = Readonly<Record<string, Readonly<Record<string, string>>>>;

const text = (label: string, template: string, values: string[] = []): ProblemText => ({
  label,
  template,
  values,
});

/** The parser's own problems (`''`) and those of the built-in argument types. */
export const BUILTIN_PROBLEMS: Readonly<
  Record<
    string,
    { readonly label: string; readonly problems: Readonly<Record<string, ProblemText>> }
  >
> = {
  '': {
    label: 'General',
    problems: {
      missing: text('Missing argument', 'Missing <{argument}>.', ['argument']),
      tooManyWords: text('Too many words', 'Too many words.'),
      missingQuote: text('Missing closing quote', 'Missing closing ".'),
      missingSub: text('Missing subcommand', 'Missing <{subcommands}>.', ['subcommands']),
      unknownSub: text('Unknown subcommand', '"{word}" isn\'t one of {subcommands}.', [
        'word',
        'subcommands',
      ]),
      unreadable: text('Type unavailable', 'I can\'t read "{word}" right now.', ['word']),
    },
  },
  number: {
    label: 'Number',
    problems: {
      notANumber: text('Not a number', '"{word}" isn\'t a number.', ['word']),
      notWhole: text('Not a whole number', '"{word}" isn\'t a whole number.', ['word']),
      tooSmall: text('Too small', '"{word}" is less than {min}.', ['word', 'min']),
      tooLarge: text('Too large', '"{word}" is more than {max}.', ['word', 'max']),
    },
  },
  choice: {
    label: 'Choice',
    problems: {
      notAChoice: text('Not one of the choices', '"{word}" isn\'t one of {choices}.', [
        'word',
        'choices',
      ]),
    },
  },
  viewer: {
    label: 'Viewer',
    problems: {
      notFound: text('Not found', "I can't find @{login} on {platform}.", ['login', 'platform']),
      unreachable: text('Lookup unavailable', "I can't look up viewers on {platform} right now.", [
        'platform',
      ]),
    },
  },
  time: {
    label: 'Time',
    problems: { notATime: text('Not a time', '"{word}" isn\'t a time.', ['word']) },
  },
  duration: {
    label: 'Duration',
    problems: { notADuration: text('Not a duration', '"{word}" isn\'t a duration.', ['word']) },
  },
};

/** A record's own entry: keys like `constructor` are data here, never `Object.prototype`. */
export function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

const declaredProblem = (
  problems: Readonly<Record<string, ProblemText>> | undefined,
  key: string,
): ProblemText | undefined => (problems === undefined ? undefined : own(problems, key));

/** How a problem value reads in its text: as is, objects as JSON (at most 100 characters). */
export function problemValueText(value: unknown): string {
  if (typeof value === 'object' && value !== null) {
    return (JSON.stringify(value) as string | undefined)?.slice(0, 100) ?? '';
  }
  return String(value);
}

const UNREADABLE = BUILTIN_PROBLEMS['']?.problems.unreadable?.template ?? '';

/**
 * The template a problem renders with (`template`) and its default (`fallback`, used when the
 * user's text fails to render). `known: false`: the type never declared that key, so the
 * general "can't read" text stands in.
 */
export function problemTemplate(
  problem: Problem,
  pluginTypes: Readonly<Record<string, Readonly<Record<string, ProblemText>>>>,
  overrides: ProblemOverrides,
): { readonly template: string; readonly fallback: string; readonly known: boolean } {
  const declared = declaredProblem(
    own(BUILTIN_PROBLEMS, problem.type)?.problems ?? own(pluginTypes, problem.type),
    problem.key,
  );
  if (declared === undefined) return { template: UNREADABLE, fallback: UNREADABLE, known: false };
  return {
    template: own(own(overrides, problem.type) ?? {}, problem.key) ?? declared.template,
    fallback: declared.template,
    known: true,
  };
}
