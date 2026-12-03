/** Edits of one value's expression: its format chain, fallback and base, as the value popover makes them. */
import {
  chainType,
  formatsFor,
  formatValue,
  parseExpr,
  printExpr,
  type Expr,
  type Format,
  type FormatName,
  type FormatOptions,
  type FlowType,
} from '@petalbot/flows';
import { valueRanges } from './pill-text.ts';

const edit = (source: string, change: (expr: Expr) => Expr): string => {
  const parsed = parseExpr(source);
  return parsed.ok ? printExpr(change(parsed.expr)) : source;
};

export function formatsOf(source: string): readonly Format[] {
  const parsed = parseExpr(source);
  return parsed.ok ? parsed.expr.formats : [];
}

export const withFormats = (source: string, formats: readonly Format[]): string =>
  edit(source, (expr) => ({ ...expr, formats }));

export function moveFormat(formats: readonly Format[], from: number, step: -1 | 1): Format[] {
  const to = from + step;
  const next = [...formats];
  const moved = next[from];
  const other = next[to];
  if (moved === undefined || other === undefined) return next;
  next[from] = other;
  next[to] = moved;
  return next;
}

/** The text after each format of the chain, from a sample. */
export function chainResults(
  sample: unknown,
  type: FlowType | undefined,
  formats: readonly Format[],
  options: FormatOptions = {},
): string[] {
  return formats.map((_, at) =>
    formatValue(sample, formats.slice(0, at + 1), { ...options, ...(type ? { type } : {}) }),
  );
}

/** The formats that fit the type the chain ends with; none for an unknown type. */
export function addableFormats(
  type: FlowType | undefined,
  formats: readonly Format[],
): FormatName[] {
  if (type === undefined) return [];
  const end = chainType(type, formats);
  return end.ok ? [...formatsFor(end.type)] : [];
}

/** The longest start of the chain that fits `type`. */
export function fittingFormats(type: FlowType | undefined, formats: readonly Format[]): Format[] {
  if (type === undefined) return [];
  const checked = chainType(type, formats);
  return checked.ok ? [...formats] : formats.slice(0, checked.at);
}

/** A format as "Add format" adds it: word formats start with words to edit. */
export function newFormat(name: FormatName): Format {
  const words = name === 'count' || name === 'plural' ? ['item', 'items'] : [];
  return { name, args: words.map((value) => ({ kind: 'literal', value })) };
}

export function fallbackOf(source: string): string | undefined {
  const parsed = parseExpr(source);
  if (!parsed.ok || parsed.expr.kind !== 'path') return undefined;
  const value = parsed.expr.fallback?.value;
  return value === undefined ? undefined : String(value);
}

export const withFallback = (source: string, text: string | undefined): string =>
  edit(source, (expr) => {
    if (expr.kind !== 'path') return expr;
    const rest = { kind: 'path', path: expr.path, args: expr.args, formats: expr.formats } as const;
    return text === undefined ? rest : { ...rest, fallback: { kind: 'literal', value: text } };
  });

/** "Change value...": the picked value with the old fallback and the formats that still fit. */
export function replaceBase(source: string, picked: string, type: FlowType | undefined): string {
  const old = parseExpr(source);
  const next = parseExpr(picked);
  if (!next.ok) return picked;
  if (!old.ok) return picked;
  const formats = fittingFormats(type, old.expr.formats);
  const fallback = old.expr.kind === 'path' ? old.expr.fallback : undefined;
  return printExpr(
    next.expr.kind === 'path' && fallback !== undefined
      ? { ...next.expr, fallback, formats }
      : { ...next.expr, formats },
  );
}

/**
 * "Include the number": `{x} {x | plural 'a' 'b'}` (the plural value starting at `at`) becomes
 * `{x | count 'a' 'b'}`. Undefined unless its only format is `plural` and the same `x` without
 * formats sits right before it, one space between.
 */
export function includeNumber(
  text: string,
  at: number,
): { readonly from: number; readonly to: number; readonly insert: string } | undefined {
  const ranges = valueRanges(text);
  const index = ranges.findIndex((range) => range.from === at);
  const word = ranges[index];
  const number = ranges[index - 1];
  if (word === undefined || number?.to !== at - 1) return undefined;
  if (text.charAt(at - 1) !== ' ') return undefined;
  const wordExpr = parseExpr(word.source);
  const numberExpr = parseExpr(number.source);
  if (!wordExpr.ok || !numberExpr.ok) return undefined;
  const [plural, ...rest] = wordExpr.expr.formats;
  if (plural?.name !== 'plural' || rest.length > 0 || numberExpr.expr.formats.length > 0) {
    return undefined;
  }
  if (printExpr({ ...wordExpr.expr, formats: [] }) !== printExpr(numberExpr.expr)) return undefined;
  const merged = printExpr({ ...wordExpr.expr, formats: [{ ...plural, name: 'count' }] });
  return { from: number.from, to: word.to, insert: `{${merged}}` };
}

/** The arguments of a random number or a pick, as the value popover edits them. */
export function callArgs(
  source: string,
):
  | { readonly fn: 'random'; readonly from: number; readonly to: number }
  | { readonly fn: 'pick'; readonly texts: readonly string[] }
  | undefined {
  const parsed = parseExpr(source);
  if (!parsed.ok || parsed.expr.kind !== 'call') return undefined;
  const values = parsed.expr.args.map((arg) => arg.value);
  if (parsed.expr.fn === 'random') {
    return { fn: 'random', from: Number(values[0]), to: Number(values[1]) };
  }
  if (parsed.expr.fn === 'pick') return { fn: 'pick', texts: values.map(String) };
  return undefined;
}

/** A function value with new arguments, its formats kept; other sources unchanged. */
export const withCallArgs = (source: string, args: readonly (string | number)[]): string =>
  edit(source, (expr) =>
    expr.kind === 'call'
      ? { ...expr, args: args.map((value) => ({ kind: 'literal', value })) }
      : expr,
  );
