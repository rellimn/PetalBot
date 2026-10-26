import { describe, expect, it } from 'vitest';
import { allows, roleOf, skipsLimits } from '../src/roles.ts';

const badges = (
  on: Partial<Record<'broadcaster' | 'moderator' | 'vip' | 'subscriber', boolean>>,
) => ({
  broadcaster: false,
  moderator: false,
  vip: false,
  subscriber: false,
  ...on,
});

describe('roles', () => {
  it('climbs the ladder', () => {
    expect(allows('subscriber', 'vip')).toBe(true);
    expect(allows('vip', 'subscriber')).toBe(false);
    expect(allows('everyone', 'everyone')).toBe(true);
    expect(allows('broadcaster', 'mod')).toBe(false);
    expect(allows('mod', 'broadcaster')).toBe(true);
  });

  it('reads the highest badge', () => {
    expect(roleOf(badges({}))).toBe('everyone');
    expect(roleOf(badges({ subscriber: true }))).toBe('subscriber');
    expect(roleOf(badges({ subscriber: true, vip: true }))).toBe('vip');
    expect(roleOf(badges({ vip: true, moderator: true }))).toBe('mod');
    expect(roleOf(badges({ moderator: true, broadcaster: true }))).toBe('broadcaster');
  });

  it('lets the broadcaster and mods skip limits', () => {
    expect(skipsLimits(badges({ broadcaster: true }))).toBe(true);
    expect(skipsLimits(badges({ moderator: true }))).toBe(true);
    expect(skipsLimits(badges({ vip: true }))).toBe(false);
  });
});
