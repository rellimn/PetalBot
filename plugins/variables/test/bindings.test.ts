import { describe, expect, it } from 'vitest';
import { slotValues, variableIdsOf } from '../src/bindings.ts';
import { builtinOf } from '../src/builtins.ts';
import { DisplayConfig } from '../src/contract.ts';
import { subGoal } from './component/fixtures.ts';

const counter = builtinOf('builtin:counter');

describe('bindings', () => {
  it('unbound slots follow the overlay variable', () => {
    if (counter === undefined) throw new Error('no Counter');
    const config = DisplayConfig.parse({ variable: 'v1' });
    expect(variableIdsOf(config, counter)).toEqual(['v1']);
    expect(slotValues(config, counter, { v1: { name: 'deaths', value: 12 } })).toEqual({
      label: 'deaths',
      value: 12,
    });
  });

  it('binds variables, names and fixed text, and ignores unknown kinds', () => {
    const config = DisplayConfig.parse({
      variable: 'v1',
      component: 'component:sg',
      bindings: {
        g: { kind: 'variable', variable: 'v2' },
        h: { kind: 'fixed', value: 'Daily subs (eating a chili)' },
      },
    });
    const values = {
      v1: { name: 'subsToday', value: 7 },
      v2: { name: 'subGoal', value: 10 },
    };
    expect(variableIdsOf(config, subGoal)).toEqual(['v1', 'v2']);
    expect(slotValues(config, subGoal, values)).toEqual({
      current: 7,
      goal: 10,
      hint: 'Daily subs (eating a chili)',
    });
    const later = { ...config, bindings: { ...config.bindings, h: { kind: 'plugin', x: 1 } } };
    expect(slotValues(later, subGoal, values).hint).toBe('subsToday');
    const named = { ...config, bindings: { h: { kind: 'variableName', variable: 'v2' } } };
    expect(slotValues(named, subGoal, values).hint).toBe('subGoal');
    expect(variableIdsOf(named, subGoal)).toEqual(['v1', 'v2']);
  });

  it('gives a number slot bound to fixed numeric text a number', () => {
    const config = DisplayConfig.parse({
      variable: 'v1',
      bindings: { g: { kind: 'fixed', value: ' 10 ' }, h: { kind: 'fixed', value: '10' } },
    });
    const values = slotValues(config, subGoal, { v1: { name: 'a', value: 7 } });
    expect(values.goal).toBe(10);
    expect(values.hint).toBe('10');
    const words = { ...config, bindings: { g: { kind: 'fixed', value: 'ten' } } };
    expect(slotValues(words, subGoal, {}).goal).toBe('ten');
  });

  it('leaves a slot bound to a missing variable unset', () => {
    const config = DisplayConfig.parse({
      variable: 'v1',
      bindings: { g: { kind: 'variable', variable: 'gone' } },
    });
    expect(slotValues(config, subGoal, { v1: { name: 'a', value: 1 } }).goal).toBeUndefined();
  });
});
