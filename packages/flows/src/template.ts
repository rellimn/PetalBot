/**
 * Templates only produce text. One parser for the server and the panel, so previews and warnings
 * match what runs. Inserted values are never parsed again, and nothing is evaluated.
 *
 * Syntax inside `{...}`: `path (name=(path|literal))* (?? literal)? (| format literal*)*`, or a
 * function `random a b` / `pick 'a' 'b' ...` / `now` with formats. `{{` and `}}` are literal braces.
 */
import {
  formatValue,
  isFormatName,
  FORMAT_ARITY,
  FORMAT_OPTION,
  type FormatName,
  type FormatOptions,
} from './formats.ts';
import { formatStamp, localTimeZone } from './time.ts';
import type { FlowType } from './types.ts';

export interface Literal {
  readonly kind: 'literal';
  readonly value: string | number;
}
export interface Format {
  readonly name: FormatName;
  readonly args: readonly Literal[];
}
export type FunctionName = 'random' | 'pick' | 'now';
export interface PathExpr {
  readonly kind: 'path';
  readonly path: readonly string[];
  readonly args: Readonly<Record<string, PathExpr | Literal>>;
  readonly fallback?: Literal;
  readonly formats: readonly Format[];
}
export interface CallExpr {
  readonly kind: 'call';
  readonly fn: FunctionName;
  readonly args: readonly Literal[];
  readonly formats: readonly Format[];
}
export type Expr = PathExpr | CallExpr;
export interface Template {
  readonly parts: readonly (string | Expr)[];
}
export interface TemplateError {
  readonly message: string;
  readonly start: number;
  readonly end: number;
}
export type Resolved =
  | {
      readonly ok: true;
      readonly value: unknown;
      /** When known: a `time` shows as a time, not as its milliseconds. */
      readonly type?: FlowType;
    }
  | { readonly ok: false; readonly missing: true }
  | { readonly ok: false; readonly error: string };

export type ParseResult =
  | { readonly ok: true; readonly template: Template }
  | { readonly ok: false; readonly errors: readonly TemplateError[] };
export type ExprResult =
  | { readonly ok: true; readonly expr: Expr }
  | { readonly ok: false; readonly errors: readonly TemplateError[] };

const FUNCTIONS: ReadonlySet<string> = new Set<FunctionName>(['random', 'pick', 'now']);
const IDENT = /[A-Za-z_][A-Za-z0-9_]*/y;
const ID = /#[A-Za-z0-9]+/y;
const NUMBER = /-?\d+(?:\.\d+)?/y;

class ParseError extends Error {
  readonly start: number;
  readonly end: number;

  constructor(message: string, start: number, end: number) {
    super(message);
    this.start = start;
    this.end = end;
  }
}

/** Parses one expression (the inside of `{...}`) starting at `offset` in the source. */
class ExprParser {
  #pos = 0;
  readonly text: string;
  readonly offset: number;

  constructor(text: string, offset: number) {
    this.text = text;
    this.offset = offset;
  }

  parse(): Expr {
    this.#space();
    if (this.#atEnd()) this.#fail('Empty value', 0, this.text.length);
    const head = this.#peekIdent();
    const expr: Expr =
      head !== undefined && FUNCTIONS.has(head) && this.text[this.#pos + head.length] !== '.'
        ? this.#call(head as FunctionName)
        : this.#pathExpr();
    this.#space();
    if (!this.#atEnd())
      this.#fail(`Unexpected "${this.text.slice(this.#pos)}"`, this.#pos, this.text.length);
    return expr;
  }

  #call(fn: FunctionName): CallExpr {
    this.#pos += fn.length;
    const args: Literal[] = [];
    for (;;) {
      this.#space();
      if (this.#atEnd() || this.text[this.#pos] === '|') break;
      args.push(this.#literal());
    }
    if (fn === 'random' && (args.length !== 2 || args.some((a) => typeof a.value !== 'number'))) {
      this.#fail('random needs two numbers: {random 1 100}', 0, this.text.length);
    }
    if (fn === 'pick' && args.length === 0)
      this.#fail("pick needs texts: {pick 'a' 'b'}", 0, this.text.length);
    if (fn === 'now' && args.length > 0) this.#fail('now takes nothing', 0, this.text.length);
    return { kind: 'call', fn, args, formats: this.#formats() };
  }

  #pathExpr(): PathExpr {
    const path = this.#path();
    const args: Record<string, PathExpr | Literal> = {};
    let fallback: Literal | undefined;
    for (;;) {
      this.#space();
      if (this.#atEnd() || this.text[this.#pos] === '|') break;
      if (this.text.startsWith('??', this.#pos)) {
        this.#pos += 2;
        this.#space();
        fallback = this.#literal();
        continue;
      }
      if (fallback !== undefined)
        this.#fail('Write arguments before ??', this.#pos, this.text.length);
      const start = this.#pos;
      const name = this.#ident();
      if (this.text[this.#pos] !== '=')
        this.#fail(`Expected "=" after "${name}"`, start, this.#pos);
      this.#pos += 1;
      const quoted = this.text[this.#pos] === "'" || NUMBER.test(this.#rest());
      args[name] = quoted
        ? this.#literal()
        : { kind: 'path', path: this.#path(), args: {}, formats: [] };
    }
    return {
      kind: 'path',
      path,
      args,
      ...(fallback ? { fallback } : {}),
      formats: this.#formats(),
    };
  }

  #path(): string[] {
    const path = [this.#segment()];
    while (this.text[this.#pos] === '.') {
      this.#pos += 1;
      // A step may be named with spaces: its name runs to the next dot.
      if (path.length === 1 && path[0] === 'steps' && this.text[this.#pos] !== '#') {
        const start = this.#pos;
        const end = this.text.indexOf('.', start);
        if (end < 0)
          this.#fail('A step value needs a field: steps.<step>.<field>', start, this.text.length);
        const name = this.text.slice(start, end).trim();
        if (name === '') this.#fail('Empty step name', start, end);
        path.push(name);
        this.#pos = end;
        continue;
      }
      path.push(this.#segment());
    }
    return path;
  }

  #segment(): string {
    ID.lastIndex = this.#pos;
    const id = ID.exec(this.text);
    if (id) {
      this.#pos += id[0].length;
      return id[0];
    }
    return this.#ident();
  }

  #formats(): Format[] {
    const formats: Format[] = [];
    for (;;) {
      this.#space();
      if (this.text[this.#pos] !== '|') return formats;
      this.#pos += 1;
      this.#space();
      const start = this.#pos;
      const name = this.#ident();
      if (!isFormatName(name)) this.#fail(`Unknown format "${name}"`, start, this.#pos);
      const args: Literal[] = [];
      for (;;) {
        this.#space();
        if (this.#atEnd() || this.text[this.#pos] === '|') break;
        args.push(this.#literal());
      }
      const option = FORMAT_OPTION[name];
      const extra = option === undefined ? 0 : args.length - FORMAT_ARITY[name];
      if (extra === 1 && args.at(-1)?.value !== option) {
        this.#fail(`${name}'s third argument can only be '${String(option)}'`, start, this.#pos);
      } else if (extra !== 1 && args.length !== FORMAT_ARITY[name]) {
        this.#fail(`${name} takes ${String(FORMAT_ARITY[name])} argument(s)`, start, this.#pos);
      }
      formats.push({ name, args });
    }
  }

  #literal(): Literal {
    const start = this.#pos;
    if (this.text[this.#pos] === "'") {
      let value = '';
      this.#pos += 1;
      while (this.#pos < this.text.length) {
        const char = this.text.charAt(this.#pos);
        if (char === '\\' && this.#pos + 1 < this.text.length) {
          value += this.text.charAt(this.#pos + 1);
          this.#pos += 2;
        } else if (char === "'") {
          this.#pos += 1;
          return { kind: 'literal', value };
        } else {
          value += char;
          this.#pos += 1;
        }
      }
      this.#fail('Unclosed quote', start, this.text.length);
    }
    NUMBER.lastIndex = this.#pos;
    const number = NUMBER.exec(this.text);
    if (number) {
      this.#pos += number[0].length;
      return { kind: 'literal', value: Number(number[0]) };
    }
    return this.#fail("Expected a 'text' or a number", start, this.text.length);
  }

  #ident(): string {
    IDENT.lastIndex = this.#pos;
    const match = IDENT.exec(this.text);
    if (!match) return this.#fail('Expected a name', this.#pos, this.text.length);
    this.#pos += match[0].length;
    return match[0];
  }

  #peekIdent(): string | undefined {
    IDENT.lastIndex = this.#pos;
    return IDENT.exec(this.text)?.[0];
  }

  #rest(): string {
    return this.text.slice(this.#pos);
  }

  #space(): void {
    while (this.text[this.#pos] === ' ') this.#pos += 1;
  }

  #atEnd(): boolean {
    return this.#pos >= this.text.length;
  }

  #fail(message: string, start: number, end: number): never {
    throw new ParseError(message, this.offset + start, this.offset + end);
  }
}

function parseInner(text: string, offset: number): Expr {
  return new ExprParser(text, offset).parse();
}

/** Where the `{` at `open` closes, skipping quoted literals; -1 if it never does. */
export function closingBrace(text: string, open: number): number {
  let quoted = false;
  for (let i = open + 1; i < text.length; i += 1) {
    const char = text[i];
    if (quoted && char === '\\') i += 1;
    else if (char === "'") quoted = !quoted;
    else if (!quoted && char === '}') return i;
  }
  return -1;
}

export function parseTemplate(text: string): ParseResult {
  const parts: (string | Expr)[] = [];
  const errors: TemplateError[] = [];
  let literal = '';
  let i = 0;
  while (i < text.length) {
    const char = text.charAt(i);
    if (char === '{' && text[i + 1] === '{') {
      literal += '{';
      i += 2;
    } else if (char === '}' && text[i + 1] === '}') {
      literal += '}';
      i += 2;
    } else if (char === '}') {
      errors.push({ message: 'Write }} for a literal }', start: i, end: i + 1 });
      i += 1;
    } else if (char === '{') {
      const close = closingBrace(text, i);
      if (close < 0) {
        errors.push({ message: 'Unclosed {', start: i, end: text.length });
        break;
      }
      try {
        const expr = parseInner(text.slice(i + 1, close), i + 1);
        if (literal !== '') parts.push(literal);
        literal = '';
        parts.push(expr);
      } catch (error) {
        if (!(error instanceof ParseError)) throw error;
        errors.push({ message: error.message, start: error.start, end: error.end });
      }
      i = close + 1;
    } else {
      literal += char;
      i += 1;
    }
  }
  if (literal !== '') parts.push(literal);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, template: { parts } };
}

/** Parses a value setting's expression (no braces). */
export function parseExpr(text: string): ExprResult {
  try {
    return { ok: true, expr: parseInner(text, 0) };
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    return { ok: false, errors: [{ message: error.message, start: error.start, end: error.end }] };
  }
}

function printLiteral(literal: Literal): string {
  return typeof literal.value === 'number'
    ? String(literal.value)
    : `'${literal.value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function printFormats(formats: readonly Format[]): string {
  return formats.map((f) => ` | ${[f.name, ...f.args.map(printLiteral)].join(' ')}`).join('');
}

export function printExpr(expr: Expr): string {
  if (expr.kind === 'call') {
    return [expr.fn, ...expr.args.map(printLiteral)].join(' ') + printFormats(expr.formats);
  }
  const args = Object.entries(expr.args).map(
    ([name, value]) =>
      ` ${name}=${value.kind === 'literal' ? printLiteral(value) : value.path.join('.')}`,
  );
  const fallback = expr.fallback ? ` ?? ${printLiteral(expr.fallback)}` : '';
  return expr.path.join('.') + args.join('') + fallback + printFormats(expr.formats);
}

/** `expr` with one more format (`count` -> `count | plural 'a' 'b'`); unchanged if it doesn't parse. */
export function appendFormat(
  expr: string,
  name: FormatName,
  args: readonly (string | number)[] = [],
): string {
  const parsed = parseExpr(expr);
  if (!parsed.ok) return expr;
  const format: Format = { name, args: args.map((value) => ({ kind: 'literal', value })) };
  return printExpr({ ...parsed.expr, formats: [...parsed.expr.formats, format] });
}

export function printTemplate(template: Template): string {
  return template.parts
    .map((part) =>
      typeof part === 'string'
        ? part.replace(/\{/g, '{{').replace(/\}/g, '}}')
        : `{${printExpr(part)}}`,
    )
    .join('');
}

/** Every expression of a template, including those used as arguments, in reading order. */
export function expressionsOf(template: Template): Expr[] {
  const found: Expr[] = [];
  const visit = (expr: Expr): void => {
    found.push(expr);
    if (expr.kind === 'path') {
      for (const arg of Object.values(expr.args)) if (arg.kind === 'path') visit(arg);
    }
  };
  for (const part of template.parts) if (typeof part !== 'string') visit(part);
  return found;
}

/** The value of a built-in function: a number for `random`, the time (ms) for `now`, text else. */
export function callValue(expr: CallExpr, now: number = Date.now()): unknown {
  switch (expr.fn) {
    case 'random': {
      const [low, high] = expr.args.map((arg) => Number(arg.value)) as [number, number];
      return Math.floor(Math.random() * (high - low + 1)) + low;
    }
    case 'pick':
      return expr.args[Math.floor(Math.random() * expr.args.length)]?.value ?? '';
    case 'now':
      return now;
  }
}

export interface Rendered {
  readonly text: string;
  readonly warnings: readonly string[];
  /** Set when a value failed and no `??` caught it: the step using it fails. */
  readonly failed?: string;
}

/** Renders with values from `resolve` (which the caller looked up beforehand). */
export function renderTemplate(
  template: Template,
  resolve: (expr: PathExpr) => Resolved,
  options: Omit<FormatOptions, 'type'> = {},
): Rendered {
  const now = options.now ?? Date.now();
  const timeZone = options.timeZone ?? localTimeZone();
  const format = { timeZone, now };
  const warnings: string[] = [];
  let failed: string | undefined;
  const text = template.parts
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part.kind === 'call') {
        // `{now}` without a format reads as it always has: 2026-10-25 21:30.
        if (part.fn === 'now' && part.formats.length === 0) return formatStamp(now, timeZone);
        return formatValue(callValue(part, now), part.formats, {
          ...format,
          ...(part.fn === 'now' ? { type: { kind: 'time' } as const } : {}),
        });
      }
      const resolved = resolve(part);
      if (resolved.ok) {
        return formatValue(resolved.value, part.formats, {
          ...format,
          ...(resolved.type === undefined ? {} : { type: resolved.type }),
        });
      }
      if (part.fallback) return formatValue(part.fallback.value, part.formats, format);
      if ('error' in resolved) {
        failed ??= resolved.error;
        return '';
      }
      warnings.push(`${part.path.join('.')} is missing`);
      return '';
    })
    .join('');
  return { text, warnings, ...(failed === undefined ? {} : { failed }) };
}
