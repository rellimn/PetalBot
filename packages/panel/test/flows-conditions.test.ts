import { describe, expect, it } from 'vitest';
import type { Check, Condition } from '@petalbot/flows';
import {
  flatten,
  hasNestedGroups,
  itemAt,
  operatorLabel,
  parsePath,
  pathText,
  setItemAt,
  turnIntoGroup,
} from '../src/flows/conditions.ts';
import { value } from './flows-fixtures.ts';

const check = (expr: string): Check => ({ left: value(expr), op: 'isSet', not: false });
const all = (...items: (Check | Condition)[]): Condition => ({ match: 'all', not: false, items });
const any = (...items: (Check | Condition)[]): Condition => ({ match: 'any', not: false, items });

describe('condition paths', () => {
  it('reads and replaces items in groups', () => {
    const c = all(check('a'), any(check('b'), check('c')));
    expect(itemAt(c, parsePath('1.1'))).toEqual(check('c'));
    expect(setItemAt(c, [1, 0], undefined)).toEqual(all(check('a'), any(check('c'))));
    expect(setItemAt(c, [0], check('x')).items[0]).toEqual(check('x'));
    expect(pathText([1, 0])).toBe('1.0');
    expect(itemAt(c, [5])).toBeUndefined();
  });

  it('turns a top check into a group of one', () => {
    expect(turnIntoGroup(all(check('a'), check('b')), 1)).toEqual(all(check('a'), all(check('b'))));
  });
});

describe('flatten', () => {
  it('lifts an inner group with the same match into its group', () => {
    const c = all(any(check('a'), any(check('b'), check('c')), check('d')));
    expect(flatten(c, [0])).toEqual(all(any(check('a'), check('b'), check('c'), check('d'))));
    expect(hasNestedGroups(flatten(c, [0]).items[0] as Condition)).toBe(false);
  });

  it('keeps inner groups with another match or Not', () => {
    const negated: Condition = { ...any(check('b')), not: true };
    const c = all(any(check('a'), all(check('x')), negated));
    expect(flatten(c, [0])).toEqual(c);
    expect(hasNestedGroups(c.items[0] as Condition)).toBe(true);
  });
});

describe('operators', () => {
  it('reads times as before and after', () => {
    expect(operatorLabel('lessThan', { kind: 'time' })).toBe('is before');
    expect(operatorLabel('greaterThan', { kind: 'time' })).toBe('is after');
    expect(operatorLabel('lessThan', { kind: 'number', integer: false })).toBe('is less than');
  });
});
