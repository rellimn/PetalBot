import { describe, expect, it } from 'vitest';
import { ComponentBody, Mode, SavedComponent } from '../../src/component/index.ts';
import { current, goal, subGoal } from './fixtures.ts';

describe('component schema', () => {
  it('accepts the sub goal component', () => {
    expect(ComponentBody.parse(subGoal)).toEqual(subGoal);
    expect(SavedComponent.parse({ ...subGoal, name: ' Sub goal ' }).name).toBe('Sub goal');
  });

  it('refuses duplicate slot names, duplicate mode names, an unknown default mode and the name automatic', () => {
    const twice = { ...subGoal, slots: [current, { ...goal, name: 'current' }] };
    expect(ComponentBody.safeParse(twice).success).toBe(false);
    const sameId = { ...subGoal, slots: [current, { ...goal, id: 'c' }] };
    expect(ComponentBody.safeParse(sameId).success).toBe(false);
    const modes = { ...subGoal, modes: [{ name: 'normal' }, { name: 'Normal' }] };
    expect(ComponentBody.safeParse(modes).success).toBe(false);
    expect(ComponentBody.safeParse({ ...subGoal, defaultMode: 'gone' }).success).toBe(false);
    expect(Mode.safeParse({ name: 'Automatic' }).success).toBe(false);
  });

  it('refuses markup over 20000 characters and more than 20 slots', () => {
    expect(ComponentBody.safeParse({ ...subGoal, markup: 'x'.repeat(20_001) }).success).toBe(false);
    const slots = Array.from({ length: 21 }, (_, i) => ({
      id: `s${String(i)}`,
      name: `s${String(i)}`,
      type: 'number',
    }));
    expect(ComponentBody.safeParse({ ...subGoal, slots }).success).toBe(false);
  });
});
