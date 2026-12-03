/**
 * Where the values are in a stored template, and the pill field's editing rules as functions of
 * CodeMirror state (pure: tested without a DOM). The document is the stored template itself.
 */
import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state';
import { closingBrace } from '@petalbot/flows';

/** A `{...}` value (`source` without the braces) or an escaped brace (`{{`, `}}`). */
export type TextRange =
  | { readonly kind: 'value'; readonly from: number; readonly to: number; readonly source: string }
  | { readonly kind: 'brace'; readonly from: number; readonly to: number };

type ValueRange = Extract<TextRange, { kind: 'value' }>;

/** The values and escaped braces of a template, in order. A `{` that never closes is left alone. */
export function textRanges(text: string): TextRange[] {
  const found: TextRange[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    const next = text.charAt(i + 1);
    if ((char === '{' && next === '{') || (char === '}' && next === '}')) {
      found.push({ kind: 'brace', from: i, to: i + 2 });
      i += 1;
      continue;
    }
    if (char !== '{') continue;
    const close = closingBrace(text, i);
    if (close < 0) continue;
    found.push({ kind: 'value', from: i, to: close + 1, source: text.slice(i + 1, close).trim() });
    i = close;
  }
  return found;
}

export const valueRanges = (text: string): ValueRange[] =>
  textRanges(text).filter((range): range is ValueRange => range.kind === 'value');

/** The value's source when the text is exactly one value. */
export function onlyValue(text: string): string | undefined {
  const ranges = textRanges(text);
  const [first] = ranges;
  return ranges.length === 1 &&
    first?.kind === 'value' &&
    first.from === 0 &&
    first.to === text.length
    ? first.source
    : undefined;
}

/**
 * Backspace/Delete (also by word) right next to a value selects it, so the next press removes it.
 * Undefined when the default command should run.
 */
export function selectValueFirst(
  state: EditorState,
  direction: 'backward' | 'forward',
): TransactionSpec | undefined {
  const { main } = state.selection;
  if (!main.empty) return undefined;
  const range = valueRanges(state.doc.toString()).find((candidate) =>
    direction === 'backward' ? candidate.to === main.head : candidate.from === main.head,
  );
  if (range === undefined) return undefined;
  return {
    selection:
      direction === 'backward'
        ? EditorSelection.single(range.to, range.from)
        : EditorSelection.single(range.from, range.to),
  };
}

/**
 * What typing a brace does: `{` opens the value picker, unless the picker was just opened by `{`
 * (search still empty), then it types a literal brace; `}` always types a literal one.
 */
export function braceTyped(
  char: '{' | '}',
  pickerOpenedByBrace: boolean,
  from: number,
  to: number,
): { readonly openPicker: true } | { readonly openPicker: false; readonly spec: TransactionSpec } {
  if (char === '{' && !pickerOpenedByBrace) return { openPicker: true };
  const insert = char === '{' ? '{{' : '}}';
  return {
    openPicker: false,
    spec: { changes: { from, to, insert }, selection: { anchor: from + 2 } },
  };
}

/** Inserts a value over the selection; the caret goes after it. */
export function insertValue(state: EditorState, source: string): TransactionSpec {
  const { from, to } = state.selection.main;
  const insert = `{${source}}`;
  return { changes: { from, to, insert }, selection: { anchor: from + insert.length } };
}

/** The value starting at `at` with a new source, or removed (`undefined`). */
export function replaceValue(
  state: EditorState,
  at: number,
  source: string | undefined,
): TransactionSpec | undefined {
  const range = valueRanges(state.doc.toString()).find((candidate) => candidate.from === at);
  if (range === undefined) return undefined;
  return {
    changes: { from: range.from, to: range.to, insert: source === undefined ? '' : `{${source}}` },
  };
}

/** The smallest change from `current` to `next` (common start and end kept); undefined if equal. */
export function outsideEdit(
  current: string,
  next: string,
): { readonly from: number; readonly to: number; readonly insert: string } | undefined {
  if (current === next) return undefined;
  let start = 0;
  const shorter = Math.min(current.length, next.length);
  while (start < shorter && current.charAt(start) === next.charAt(start)) start += 1;
  let end = 0;
  while (
    end < shorter - start &&
    current.charAt(current.length - 1 - end) === next.charAt(next.length - 1 - end)
  ) {
    end += 1;
  }
  return { from: start, to: current.length - end, insert: next.slice(start, next.length - end) };
}
