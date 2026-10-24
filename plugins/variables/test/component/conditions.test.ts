import { describe, expect, it } from 'vitest';
import { activeMode, evaluateCheck, type Check } from '../../src/component/index.ts';
import { subGoal } from './fixtures.ts';

const slots = subGoal.slots;
const check = (op: Check['op'], right?: Check['right'], slot = 'c'): Check =>
  right === undefined ? { slot, op } : { slot, op, right };

describe('mode conditions', () => {
  it('the first true condition wins, else the default', () => {
    expect(activeMode(subGoal, { current: 7, goal: 10 }, null)).toBe('normal');
    expect(activeMode(subGoal, { current: 10, goal: 10 }, null)).toBe('reached');
    const big = {
      ...subGoal,
      modes: [
        { name: 'normal', when: [] },
        { name: 'big', when: [check('atLeast', { value: '5' })] },
        ...subGoal.modes.slice(1),
      ],
    };
    expect(activeMode(big, { current: 10, goal: 10 }, null)).toBe('big');
  });

  it('a held mode wins, unknown held names count as automatic', () => {
    expect(activeMode(subGoal, { current: 10, goal: 10 }, 'hype')).toBe('hype');
    expect(activeMode(subGoal, { current: 10, goal: 10 }, 'gone')).toBe('reached');
    expect(activeMode(subGoal, { current: 10, goal: 10 }, 'HYPE')).toBe('hype');
  });

  it('compares fixed values and texts like flows', () => {
    const values = { current: 10, goal: 10, hint: 'eating a chili' };
    expect(evaluateCheck(check('contains', { value: 'CHILI' }, 'h'), slots, values)).toBe(true);
    expect(evaluateCheck(check('equals', { value: 'Eating A Chili' }, 'h'), slots, values)).toBe(
      true,
    );
    expect(evaluateCheck(check('startsWith', { value: 'eat' }, 'h'), slots, values)).toBe(true);
    expect(evaluateCheck(check('multipleOf', { value: '5' }), slots, values)).toBe(true);
    expect(evaluateCheck(check('multipleOf', { value: '0' }), slots, values)).toBe(false);
    expect(evaluateCheck(check('lessThan', { slot: 'g' }), slots, values)).toBe(false);
    expect(evaluateCheck(check('atMost', { slot: 'g' }), slots, values)).toBe(true);
    expect(evaluateCheck(check('isSet', undefined, 'h'), slots, { hint: '' })).toBe(false);
    expect(evaluateCheck(check('isSet', undefined, 'h'), slots, values)).toBe(true);
  });

  it('numeric checks on non-numbers are false', () => {
    const values = { current: 'abc', goal: 1 };
    expect(evaluateCheck(check('atLeast', { slot: 'g' }), slots, values)).toBe(false);
    expect(evaluateCheck(check('lessThan', { slot: 'g' }), slots, values)).toBe(false);
    expect(evaluateCheck(check('atLeast', { value: '1' }, 'gone'), slots, values)).toBe(false);
    expect(evaluateCheck(check('atLeast', { slot: 'gone' }), slots, { current: 5 })).toBe(false);
  });
});
