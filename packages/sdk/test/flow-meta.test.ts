import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { ConnectionId, Target, flowTypeOf } from '@petalbot/sdk';

describe('flowTypeOf', () => {
  it('marks connections and targets', () => {
    expect(flowTypeOf(ConnectionId)).toBe('connection');
    expect(flowTypeOf(Target)).toBe('target');
  });

  it('looks through optional, default and nullable', () => {
    expect(flowTypeOf(ConnectionId.optional())).toBe('connection');
    expect(flowTypeOf(ConnectionId.nullable())).toBe('connection');
    expect(flowTypeOf(Target.default({ platform: 'twitch' }))).toBe('target');
  });

  it('leaves plain schemas unmarked', () => {
    expect(flowTypeOf(z.string())).toBeUndefined();
  });

  it('keeps the schemas working', () => {
    expect(ConnectionId.parse('twitch:robin')).toBe('twitch:robin');
    expect(Target.parse({ platform: 'twitch' })).toEqual({ platform: 'twitch' });
  });
});
