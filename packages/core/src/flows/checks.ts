/** The operators of an If's checks (see OPERATORS_BY_KIND). */
import type { Operator } from '@petalbot/flows';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Text compares case-insensitively; viewers by platform and id. */
export function sameValue(left: unknown, right: unknown): boolean {
  if (typeof left === 'string' && typeof right === 'string')
    return left.toLowerCase() === right.toLowerCase();
  if (typeof left === 'number' || typeof right === 'number') return Number(left) === Number(right);
  if (isRecord(left) && isRecord(right) && 'id' in left && 'id' in right) {
    return left.id === right.id && left.platform === right.platform;
  }
  return left === right;
}

/** Characters of a text a `matches` check looks at. */
export const MAX_MATCH_TEXT = 1000;

export function isSet(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

/** Evaluates one check; a missing left value makes every operator but "is set" false. */
export function evaluateCheck(op: Operator, left: unknown, right: unknown): boolean {
  if (op === 'isSet') return isSet(left);
  if (!isSet(left)) return false;
  const text = (value: unknown) => String(value).toLowerCase();
  switch (op) {
    case 'equals':
      return sameValue(left, right);
    case 'atLeast':
      return Number(left) >= Number(right);
    case 'atMost':
      return Number(left) <= Number(right);
    case 'greaterThan':
      return Number(left) > Number(right);
    case 'lessThan':
      return Number(left) < Number(right);
    case 'contains':
      return Array.isArray(left)
        ? left.some((item) => sameValue(item, right))
        : text(left).includes(text(right));
    case 'startsWith':
      return text(left).startsWith(text(right));
    case 'matches':
      // Long texts make slow patterns slower: only the first 1000 characters are matched.
      return new RegExp(String(right), 'i').test(String(left).slice(0, MAX_MATCH_TEXT));
    case 'multipleOf': {
      const divisor = Number(right);
      return divisor !== 0 && Number(left) % divisor === 0;
    }
    case 'isTrue':
      return left === true;
  }
}
