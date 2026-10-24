import { describe, expect, it } from 'vitest';
import { checkSlotTemplates, numberProperties, renameSlot } from '../../src/component/index.ts';
import { current, hint, subGoal } from './fixtures.ts';

const n = { id: 'n', name: 'n', type: 'number' as const, sample: '' };

describe('slot templates', () => {
  it('accepts slot paths with formats', () => {
    expect(
      checkSlotTemplates("<b>{current | number}</b> {n | plural 'sub' 'subs'}", [current, n]),
    ).toEqual([]);
  });

  it('names unknown slots, other roots and functions', () => {
    expect(checkSlotTemplates('{goal}', [current])).toEqual(['Unknown slot "goal"']);
    expect(checkSlotTemplates('{vars.x}', [current])).toEqual(['Unknown slot "vars.x"']);
    expect(checkSlotTemplates('{random 1 5}', [current])).toHaveLength(1);
    expect(checkSlotTemplates('<b>{current</b>', [current])).toHaveLength(1);
  });

  it('renames a slot in markup and CSS', () => {
    const body = {
      ...subGoal,
      markup: '<i>{current}</i> {{x}}',
      css: 'width: calc(var(--current) * 1%); --currently: 1;',
    };
    const renamed = renameSlot(body, 'c', 'subs');
    expect(renamed.markup).toBe('<i>{subs}</i> {{x}}');
    expect(renamed.css).toBe('width: calc(var(--subs) * 1%); --currently: 1;');
    expect(renamed.slots[0]?.name).toBe('subs');
  });

  it('a non-number gives 0 to the custom property', () => {
    expect(numberProperties([current, hint], { current: 'x', hint: 'y' })).toEqual({
      current: '0',
    });
    expect(numberProperties([current, hint], { current: 7 })).toEqual({ current: '7' });
  });
});
