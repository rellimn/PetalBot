import { describe, expect, it } from 'vitest';
import { Viewer, sourceOf } from '../src/index.ts';

describe('platform types', () => {
  it('splits a connection id into its source', () => {
    expect(sourceOf('twitch:robin')).toEqual({ platform: 'twitch', connection: 'twitch:robin' });
    expect(sourceOf('kick:a:b')).toEqual({ platform: 'kick', connection: 'kick:a:b' });
    expect(() => sourceOf('Twitch:robin')).toThrow(TypeError);
    expect(() => sourceOf('robin')).toThrow(TypeError);
  });

  it('validates viewers with their platform and connection', () => {
    const viewer = {
      id: 'u1',
      login: 'v',
      displayName: 'V',
      platform: 'twitch',
      connection: 'twitch:robin',
    };
    expect(Viewer.parse(viewer)).toEqual(viewer);
    expect(Viewer.safeParse({ ...viewer, connection: 'robin' }).success).toBe(false);
  });
});
