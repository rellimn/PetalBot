import { describe, expect, it } from 'vitest';
import { panelRoleOf } from '../src/contract.ts';

const badges = (
  set: Partial<Record<'broadcaster' | 'moderator' | 'vip' | 'subscriber', true>>,
) => ({
  broadcaster: false,
  moderator: false,
  vip: false,
  subscriber: false,
  ...set,
});

describe('panelRoleOf', () => {
  it('maps the broadcaster to owner and moderators to mod', () => {
    expect(panelRoleOf(badges({ broadcaster: true }))).toBe('owner');
    expect(panelRoleOf(badges({ broadcaster: true, moderator: true }))).toBe('owner');
    expect(panelRoleOf(badges({ moderator: true }))).toBe('mod');
  });

  it('gives everyone else no role', () => {
    expect(panelRoleOf(badges({ vip: true }))).toBeUndefined();
    expect(panelRoleOf(badges({ subscriber: true }))).toBeUndefined();
    expect(panelRoleOf(badges({}))).toBeUndefined();
  });
});
