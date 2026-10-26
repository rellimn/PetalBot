/**
 * Server tests for the stream domain. The harness adds the `stream.platform` provider for
 * twitch:robin and pushes through it, so it acts as the platform.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError, defineContract, definePlugin } from '@petalbot/sdk';
import { createTestHarness } from '@petalbot/testing';
import { streamContract, type InboundStreamEvent } from '../src/contract.ts';
import { RECENT_LIMIT } from '../src/limits.ts';
import stream from '../src/server.ts';

const source = { platform: 'twitch', connection: 'twitch:robin' };
const twitch = { channel: 'robin', displayName: 'robin' };
const viewer = { id: 'u1', login: 'viewer', displayName: 'Viewer' };

async function connected(info: { live?: boolean; since?: number } = {}) {
  const harness = await createTestHarness(stream);
  const provided = harness.addProvider('stream.platform', 'twitch:robin', {
    info: { ...twitch, ...info },
  });
  return Object.assign(harness, { provided });
}

/** A second platform plugin that provides `key`. */
async function startPlatform(harness: Awaited<ReturnType<typeof connected>>, key: string) {
  await harness.kernel.start(
    definePlugin(defineContract({ id: 'kick', version: '1.0.0' }), {
      dependencies: [streamContract],
      setup(ctx) {
        ctx.provide('stream.platform', key, { info: twitch });
      },
    }),
  );
}

const changes = (harness: Awaited<ReturnType<typeof connected>>) =>
  harness.events.filter((event) => event.name === 'stream.connectionsChanged');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(10_000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('stream', () => {
  it('emits each pushed event under its own name, with the source and without the type', async () => {
    const harness = await connected();
    const events: InboundStreamEvent[] = [
      { type: 'online', title: 'Hello', category: 'Chess' },
      { type: 'follow', user: viewer },
      { type: 'subscription', user: viewer, tier: 1, months: 3, message: 'hi' },
      { type: 'giftSubscription', count: 5, tier: 2 },
      { type: 'raid', from: viewer, viewers: 42 },
      { type: 'support', user: viewer, amount: 500, currency: 'bits' },
      { type: 'offline' },
    ];
    for (const event of events) harness.provided.push('event', event);
    await harness.idle();
    expect(
      harness.events
        .filter((event) => event.name !== 'stream.connectionsChanged')
        .map((event) => [event.name, event.payload]),
    ).toEqual(events.map(({ type, ...payload }) => [`stream.${type}`, { ...payload, source }]));
    await harness.stop();
  });

  it('keeps the last events newest first', async () => {
    const harness = await connected();
    for (let n = 1; n <= RECENT_LIMIT + 1; n += 1) {
      harness.provided.push('event', { type: 'follow', user: { ...viewer, id: `u${String(n)}` } });
    }
    await harness.idle();
    const recent = await harness.call('stream.recent');
    expect(recent).toHaveLength(RECENT_LIMIT);
    expect(recent[0]).toEqual({
      id: expect.any(String) as string,
      timestamp: 10_000,
      event: { type: 'follow', source, user: { ...viewer, id: `u${String(RECENT_LIMIT + 1)}` } },
    });
    expect(recent.at(-1)?.event).toMatchObject({ user: { id: 'u2' } });
    await harness.stop();
  });

  it('takes live status from the info, not from pushes', async () => {
    const harness = await connected();
    harness.provided.push('event', { type: 'online', since: 4_000 });
    await harness.idle();
    // The push is an event; the platform reports the status with update.
    await expect(harness.call('stream.status')).resolves.toEqual({
      'twitch:robin': { live: false },
    });
    harness.provided.update({ ...twitch, live: true, since: 4_000 });
    await expect(harness.call('stream.status')).resolves.toEqual({
      'twitch:robin': { live: true, since: 4_000 },
    });
    await harness.stop();
  });

  it('keeps the status a platform reported when a push arrives after the update', async () => {
    const harness = await connected({ live: true, since: 4_000 });
    harness.provided.push('event', { type: 'online' });
    harness.provided.update({ ...twitch, live: false });
    await harness.idle();
    await expect(harness.call('stream.status')).resolves.toEqual({
      'twitch:robin': { live: false },
    });
    await harness.stop();
  });

  it('takes the live status a platform registers with', async () => {
    const harness = await connected({ live: true, since: 5 });
    await expect(harness.call('stream.status')).resolves.toEqual({
      'twitch:robin': { live: true, since: 5 },
    });
    await harness.stop();
  });

  it('isLive answers per connection', async () => {
    const harness = await connected({ live: true, since: 5 });
    await expect(harness.call('stream.isLive', { connection: 'twitch:robin' })).resolves.toBe(true);
    await expect(harness.call('stream.isLive', { connection: 'twitch:other' })).resolves.toBe(
      false,
    );
    harness.provided.update({ ...twitch, live: false });
    await expect(harness.call('stream.isLive', { connection: 'twitch:robin' })).resolves.toBe(
      false,
    );
    await harness.stop();
  });

  it('takes live status from update', async () => {
    const harness = await connected();
    harness.provided.update({ ...twitch, live: true, since: 7 });
    await expect(harness.call('stream.status')).resolves.toEqual({
      'twitch:robin': { live: true, since: 7 },
    });
    await harness.idle();
    expect(changes(harness)).toHaveLength(2);
    await harness.stop();
  });

  it('rejects a malformed push at the platform and emits nothing', async () => {
    const harness = await connected();
    expect(() => {
      harness.provided.push('event', { type: 'raid', from: viewer, viewers: -1 });
    }).toThrow(ValidationError);
    await harness.idle();
    await expect(harness.call('stream.recent')).resolves.toEqual([]);
    await harness.stop();
  });

  it('keeps connections and their live status across a stream restart', async () => {
    const harness = await connected({ live: true, since: 5 });
    await harness.kernel.stop('stream');
    await harness.kernel.start(stream);
    await expect(harness.call('stream.status')).resolves.toEqual({
      'twitch:robin': { live: true, since: 5 },
    });
    await harness.stop();
  });

  it('forgets a connection when its platform plugin stops, and says so', async () => {
    const harness = await connected();
    await startPlatform(harness, 'kick:robin');
    await expect(harness.call('stream.status')).resolves.toEqual({
      'twitch:robin': { live: false },
      'kick:robin': { live: false },
    });
    await harness.kernel.stop('kick');
    await expect(harness.call('stream.status')).resolves.toEqual({
      'twitch:robin': { live: false },
    });
    await harness.idle();
    expect(changes(harness)).toHaveLength(3);
    await harness.stop();
  });
});

describe('the show', () => {
  const MIN = 60_000;
  const youtube = { channel: 'robin', displayName: 'robin' };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });

  const shows = (harness: { events: readonly { name: string; payload: unknown }[] }) =>
    harness.events
      .filter((event) => event.name === 'stream.showStarted' || event.name === 'stream.showEnded')
      .map((event) => [event.name, event.payload]);

  it('starts one show when the first connection goes live', async () => {
    const harness = await connected();
    const second = harness.addProvider('stream.platform', 'youtube:robin', { info: youtube });
    harness.provided.update({ ...twitch, live: true, since: 900_000 });
    second.update({ ...youtube, live: true, since: 950_000 });
    await harness.idle();
    const started = shows(harness);
    expect(started).toHaveLength(1);
    expect(started[0]?.[0]).toBe('stream.showStarted');
    const show = (await harness.call('stream.show')) as {
      id: string;
      startedAt: number;
      live: string[];
    };
    expect(show.startedAt).toBe(900_000);
    expect(show.live.toSorted()).toEqual(['twitch:robin', 'youtube:robin']);
    await harness.stop();
  });

  it('a connection dropping inside the grace period keeps the show', async () => {
    const harness = await connected({ live: true, since: 1_000_000 });
    await harness.idle();
    const first = (await harness.call('stream.show')) as { id: string };
    harness.provided.update({ ...twitch, live: false });
    await vi.advanceTimersByTimeAsync(9 * MIN);
    harness.provided.update({ ...twitch, live: true, since: 1_540_000 });
    await vi.advanceTimersByTimeAsync(20 * MIN);
    await harness.idle();
    expect(shows(harness).map(([name]) => name)).toEqual(['stream.showStarted']);
    expect(((await harness.call('stream.show')) as { id: string }).id).toBe(first.id);
    await harness.stop();
  });

  it('ends the show after the grace period', async () => {
    const harness = await connected({ live: true, since: 1_000_000 });
    await harness.idle();
    const { id } = (await harness.call('stream.show')) as { id: string };
    vi.setSystemTime(1_200_000);
    harness.provided.update({ ...twitch, live: false });
    await vi.advanceTimersByTimeAsync(10 * MIN - 1);
    expect(shows(harness)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await harness.idle();
    expect(shows(harness)[1]).toEqual([
      'stream.showEnded',
      { id, startedAt: 1_000_000, endedAt: 1_200_000 },
    ]);
    await expect(harness.call('stream.show')).resolves.toBeNull();
    await harness.stop();
  });

  it('ends at once with no grace period', async () => {
    const harness = await createTestHarness(stream, { settings: { graceMinutes: 0 } });
    const provided = harness.addProvider('stream.platform', 'twitch:robin', {
      info: { ...twitch, live: true, since: 1_000_000 },
    });
    await harness.idle();
    provided.update({ ...twitch, live: false });
    await vi.advanceTimersByTimeAsync(0);
    await harness.idle();
    expect(harness.events.filter((event) => event.name === 'stream.showEnded').length).toBe(1);
    await harness.stop();
  });

  it('a restart keeps the stored show', async () => {
    const harness = await connected({ live: true, since: 1_000_000 });
    await harness.idle();
    const { id } = (await harness.call('stream.show')) as { id: string };
    harness.provided.update({ ...twitch, live: false });
    await vi.advanceTimersByTimeAsync(5 * MIN);
    await harness.kernel.stop('stream');
    await harness.kernel.start(stream);
    await harness.idle();
    expect(shows(harness).map(([name]) => name)).toEqual(['stream.showStarted']);
    expect(((await harness.call('stream.show')) as { id: string }).id).toBe(id);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    await harness.idle();
    expect(shows(harness).map(([name]) => name)).toEqual([
      'stream.showStarted',
      'stream.showEnded',
    ]);
    await harness.stop();
  });

  it('a core restart keeps the show while platforms register again', async () => {
    const harness = await createTestHarness(stream, { settings: { graceMinutes: 0 } });
    const provided = harness.addProvider('stream.platform', 'twitch:robin', {
      info: { ...twitch, live: true, since: 1_000_000 },
    });
    await harness.idle();
    const { id } = (await harness.call('stream.show')) as { id: string };
    // The core stops: stream and the platform go away together.
    await harness.kernel.stop('stream');
    provided.dispose();
    await harness.kernel.start(stream);
    await vi.advanceTimersByTimeAsync(5_000);
    const again = harness.addProvider('stream.platform', 'twitch:robin', {
      info: { ...twitch, live: true, since: 1_000_000 },
    });
    await harness.idle();
    expect(shows(harness).map(([name]) => name)).toEqual(['stream.showStarted']);
    expect(((await harness.call('stream.show')) as { id: string }).id).toBe(id);
    again.update({ ...twitch, live: false });
    await vi.advanceTimersByTimeAsync(0);
    await harness.idle();
    expect(shows(harness).map(([name]) => name)).toEqual([
      'stream.showStarted',
      'stream.showEnded',
    ]);
    await harness.stop();
  });
});
