import { describe, expect, it } from 'vitest';
import { Cooldowns, UsageThrottle } from '../src/limits.ts';
import { NO_LIMITS, type Limits } from '../src/model.ts';

const clock = () => {
  let now = 1_000_000;
  return {
    now: () => now,
    advance: (seconds: number) => {
      now += seconds * 1000;
    },
  };
};
const limits = (patch: Partial<Limits>): Limits => ({ ...NO_LIMITS, ...patch });

describe('Cooldowns', () => {
  it('holds a command for everyone', () => {
    const time = clock();
    const cooldowns = new Cooldowns(time.now);
    const rules = limits({ cooldownSeconds: 10 });
    expect(cooldowns.blocked('c1', 'all', 'twitch:1', rules)).toBe(false);
    cooldowns.use('c1', 'all', 'twitch:1', rules);
    expect(cooldowns.blocked('c1', 'all', 'twitch:2', rules)).toBe(true);
    expect(cooldowns.blocked('c2', 'all', 'twitch:2', rules)).toBe(false);
    time.advance(10);
    expect(cooldowns.blocked('c1', 'all', 'twitch:2', rules)).toBe(false);
  });

  it('holds a command per viewer', () => {
    const time = clock();
    const cooldowns = new Cooldowns(time.now);
    const rules = limits({ viewerCooldownSeconds: 30 });
    cooldowns.use('c1', 'all', 'twitch:1', rules);
    expect(cooldowns.blocked('c1', 'all', 'twitch:1', rules)).toBe(true);
    expect(cooldowns.blocked('c1', 'all', 'twitch:2', rules)).toBe(false);
    time.advance(29);
    expect(cooldowns.blocked('c1', 'all', 'twitch:1', rules)).toBe(true);
    time.advance(1);
    expect(cooldowns.blocked('c1', 'all', 'twitch:1', rules)).toBe(false);
  });

  it('counts per scope, and zero means none', () => {
    const cooldowns = new Cooldowns(clock().now);
    const rules = limits({ cooldownSeconds: 10 });
    cooldowns.use('c1', 'twitch:robin', 'twitch:1', rules);
    expect(cooldowns.blocked('c1', 'youtube:robin', 'youtube:1', rules)).toBe(false);
    expect(cooldowns.blocked('c1', 'twitch:robin', 'twitch:2', rules)).toBe(true);
    cooldowns.use('c3', 'all', 'twitch:1', NO_LIMITS);
    expect(cooldowns.blocked('c3', 'all', 'twitch:1', NO_LIMITS)).toBe(false);
  });
});

describe('UsageThrottle', () => {
  it('throttles usage replies but never correct uses', () => {
    const time = clock();
    const throttle = new UsageThrottle(time.now);
    const cooldowns = new Cooldowns(time.now);
    const settings = { usageViewerSeconds: 30, usageCommandSeconds: 5 };
    const viewers = Array.from({ length: 30 }, (_, i) => `twitch:${String(i)}`);
    const allowed = viewers.filter((viewer) => throttle.allow('so', viewer, settings));
    expect(allowed).toEqual(['twitch:0']);
    time.advance(5);
    expect(throttle.allow('so', 'twitch:0', settings)).toBe(false);
    expect(throttle.allow('so', 'twitch:1', settings)).toBe(true);
    expect(throttle.allow('other', 'twitch:2', settings)).toBe(true);
    time.advance(25);
    expect(throttle.allow('so', 'twitch:0', settings)).toBe(true);
    // The throttle never touches the command's own limits.
    expect(cooldowns.blocked('so', 'all', 'twitch:5', limits({ cooldownSeconds: 60 }))).toBe(false);
  });

  it('allows every usage reply when both are zero', () => {
    const throttle = new UsageThrottle(clock().now);
    const settings = { usageViewerSeconds: 0, usageCommandSeconds: 0 };
    expect(throttle.allow('so', 'twitch:1', settings)).toBe(true);
    expect(throttle.allow('so', 'twitch:1', settings)).toBe(true);
  });
});
