/**
 * Checks a stream theme token value by its kind, as typed in the panel (the server only checks
 * length and forbidden characters). `other` tokens are only checked for being filled in and for ; { }.
 */
import type { TokenKind } from '../app/endpoints.ts';

type Supports = (property: string, value: string) => boolean;

const PROPERTY = {
  color: { property: 'color', error: 'Enter a color, like #f49ac1' },
  size: { property: 'width', error: 'Enter a size, like 12px' },
  font: { property: 'font-family', error: 'Enter a font name' },
} as const;

/** The error to show by the field, or undefined when the value fits its kind. */
export function checkTokenValue(
  kind: TokenKind,
  value: string,
  supports: Supports = (property, candidate) => CSS.supports(property, candidate),
): string | undefined {
  if (value.trim() === '') return 'Enter a value';
  // The server's rule: a value can't break out of its CSS declaration.
  if (/[;{}]/.test(value)) return 'A value cannot contain ; { or }';
  if (kind === 'other') return undefined;
  const { property, error } = PROPERTY[kind];
  return supports(property, value) ? undefined : error;
}

/** A footer's blocked reason for token errors: the one field named, or how many to fix. */
export function blockedByTokens(errors: ReadonlyMap<string, string>): string | undefined {
  if (errors.size === 0) return undefined;
  if (errors.size > 1) return `Fix ${String(errors.size)} values`;
  const [name, error] = [...errors][0] ?? ['', ''];
  return `${name}: ${error}`;
}
