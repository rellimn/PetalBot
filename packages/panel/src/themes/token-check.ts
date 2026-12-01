/**
 * Checks a stream theme token value by its kind, as typed in the panel (the server only checks
 * length and forbidden characters). `other` tokens are never checked beyond being filled in.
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
  if (kind === 'other') return undefined;
  const { property, error } = PROPERTY[kind];
  return supports(property, value) ? undefined : error;
}
