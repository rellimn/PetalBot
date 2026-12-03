/** How a pill reads (its breadcrumb and formats) and the sample a popover shows for it. */
import {
  callValue,
  parseExpr,
  type Expr,
  type Format,
  type FormatName,
  type FlowType,
} from '@petalbot/flows';
import { breadcrumb } from './search.ts';
import { textRanges } from './pill-text.ts';
import type { ValueGroup } from './values.ts';

/** The formats' names in the panel. */
export const FORMAT_LABELS: Readonly<Record<FormatName, string>> = {
  number: 'With separators',
  duration: 'Duration',
  count: 'With a word',
  plural: 'Word for the count',
  upper: 'Uppercase',
  lower: 'Lowercase',
  date: 'Date',
  datetime: 'Date and time',
  relative: 'Relative',
};

/** A format's name after "as" on a pill. */
function shortName(format: Format): string {
  switch (format.name) {
    case 'count':
    case 'plural':
      return String(format.args[1]?.value ?? '');
    case 'number':
      return '1,234';
    case 'relative':
      return 'relative time';
    default:
      return FORMAT_LABELS[format.name].toLowerCase();
  }
}

export interface PillLabel {
  readonly crumbs: readonly string[];
  /** "as hugs, uppercase"; undefined without formats. */
  readonly formats: string | undefined;
  /** The groups offer the value (functions always). */
  readonly known: boolean;
  /** The expression parses. */
  readonly valid: boolean;
}

function callLabel(expr: Extract<Expr, { kind: 'call' }>): string {
  switch (expr.fn) {
    case 'random':
      return `Random number ${String(expr.args[0]?.value ?? '')}-${String(expr.args[1]?.value ?? '')}`;
    case 'pick':
      return `Pick one of ${String(expr.args.length)}`;
    case 'now':
      return 'Now';
  }
}

/** The value's path without arguments, fallback and formats; undefined for functions and errors. */
export function baseExpr(source: string): string | undefined {
  const parsed = parseExpr(source);
  return parsed.ok && parsed.expr.kind === 'path' ? parsed.expr.path.join('.') : undefined;
}

/** How a pill reads: its breadcrumb (from the groups, else `display`) and its formats. */
export function pillLabel(
  source: string,
  groups: readonly ValueGroup[],
  display: (expr: string) => string = (expr) => expr,
): PillLabel {
  const parsed = parseExpr(source);
  if (!parsed.ok) return { crumbs: [source], formats: undefined, known: false, valid: false };
  const { expr } = parsed;
  const formats =
    expr.formats.length === 0 ? undefined : `as ${expr.formats.map(shortName).join(', ')}`;
  if (expr.kind === 'call') return { crumbs: [callLabel(expr)], formats, known: true, valid: true };
  const base = expr.path.join('.');
  const crumbs = breadcrumb(groups, base);
  return crumbs === undefined
    ? { crumbs: [display(base)], formats, known: false, valid: true }
    : { crumbs, formats, known: true, valid: true };
}

/** The sample a popover shows for a value: from the field's samples, or a function's fixed one. */
export function valueSample(
  samples: Readonly<Record<string, unknown>>,
  source: string,
  now: number = Date.now(),
): unknown {
  const parsed = parseExpr(source);
  if (!parsed.ok) return undefined;
  const { expr } = parsed;
  if (expr.kind === 'call') {
    // Fixed samples: the lowest random number, the first word picked.
    if (expr.fn === 'random' || expr.fn === 'pick') return expr.args[0]?.value;
    return callValue(expr, now);
  }
  let current: unknown = samples;
  for (const key of expr.path) {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, key)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/** A made-up value of a type, for values without a sample (those with inputs). */
export function typeExample(type: FlowType | undefined, now: number = Date.now()): unknown {
  switch (type?.kind) {
    case 'number':
      return 1234;
    case 'text':
      return 'Text';
    case 'time':
      return now;
    case 'viewer':
      return { displayName: 'TestViewer' };
    case 'yesno':
      return true;
    default:
      return undefined;
  }
}

/** A template as plain text, each value by its name ("Hi Command > User"): for placeholders. */
export function pillPlainText(
  template: string,
  groups: readonly ValueGroup[],
  display?: (expr: string) => string,
): string {
  let text = '';
  let at = 0;
  for (const range of textRanges(template)) {
    text += template.slice(at, range.from);
    text +=
      range.kind === 'brace'
        ? template.charAt(range.from)
        : pillLabel(range.source, groups, display).crumbs.join(' > ');
    at = range.to;
  }
  return text + template.slice(at);
}
