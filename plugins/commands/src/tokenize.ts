import type { Problem } from './problems.ts';

/** One argument word: `start`/`end` index the text it came from (quotes included). */
export interface Word {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly quoted: boolean;
}

export type Tokens =
  | { readonly ok: true; readonly words: readonly Word[] }
  | { readonly ok: false; readonly problem: Problem };

const SPACE = /\s/;

/** Splits on whitespace; `"two words"` is one word and `\"` a quote inside quotes. */
export function tokenize(text: string): Tokens {
  const words: Word[] = [];
  let at = 0;
  while (at < text.length) {
    if (SPACE.test(text.charAt(at))) {
      at += 1;
      continue;
    }
    const start = at;
    if (text.charAt(at) === '"') {
      let word = '';
      at += 1;
      for (;;) {
        if (at >= text.length) {
          return { ok: false, problem: { type: '', key: 'missingQuote', values: {} } };
        }
        const char = text.charAt(at);
        if (char === '\\' && text.charAt(at + 1) === '"') {
          word += '"';
          at += 2;
        } else if (char === '"') {
          at += 1;
          break;
        } else {
          word += char;
          at += 1;
        }
      }
      words.push({ text: word, start, end: at, quoted: true });
    } else {
      while (at < text.length && !SPACE.test(text.charAt(at))) at += 1;
      words.push({ text: text.slice(start, at), start, end: at, quoted: false });
    }
  }
  return { ok: true, words };
}

/** The text from `word` on, as typed (quotes kept), trimmed. */
export const restFrom = (text: string, word: Word): string => text.slice(word.start).trim();
