import { afterEach, describe, expect, it, vi } from 'vitest';
import { balanceEvents, createCurrency, kim, robin, start } from './helpers.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('earn while watching', () => {
  it('earns while live through the ticker', async () => {
    // ulid needs a clock past 0.
    const t0 = Date.UTC(2026, 0, 1);
    vi.useFakeTimers({ now: t0 });
    const bot = { id: 'b1', login: 'petalbot', displayName: 'PetalBot' };
    const harness = await start({
      stream: { rpc: { show: () => ({ id: 's1', startedAt: t0, live: ['twitch:robin'] }) } },
      chat: {
        rpc: {
          presentViewers: () => ({
            ok: true,
            viewers: [robin, kim, { ...bot, platform: 'twitch', connection: 'twitch:robin' }],
          }),
          connections: () => [
            {
              id: 'twitch:robin',
              platform: 'twitch',
              channel: 'robin',
              displayName: 'Robin',
              isDefault: true,
              capabilities: ['presentViewers'],
              platformLabel: 'Twitch',
              accent: null,
              bot,
            },
          ],
        },
      },
    });
    const petals = await createCurrency(harness, 'Petals', {
      earning: { enabled: true, amount: 10, minutes: 5, chatterBonus: 0, subscriberBonus: 0 },
    });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await harness.idle();
    expect(balanceEvents(harness)).toEqual([
      expect.objectContaining({ currency: petals, user: robin, after: 10, kind: 'watching' }),
      expect.objectContaining({ currency: petals, user: kim, after: 10, kind: 'watching' }),
    ]);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const listed = await harness.call('currency.history', {
      currency: petals,
      viewer: { platform: 'twitch', id: robin.id },
    });
    expect(listed.entries.map((entry) => [entry.kind, entry.delta, entry.after])).toEqual([
      ['watching', 20, 20],
    ]);
    await harness.stop();
  });

  it('a chatter seen with new names keeps their balance', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 3 });
    harness.emit('chat.message', {
      id: 'm1',
      source: { platform: 'twitch', connection: 'twitch:robin' },
      user: {
        id: robin.id,
        login: 'robyn',
        displayName: 'Robyn',
        badges: { broadcaster: false, moderator: false, vip: false, subscriber: false },
      },
      text: 'hi',
      fromBot: false,
      timestamp: 0,
    });
    await harness.idle();
    const top = await harness.call('currency.top', { currency: petals, limit: 1 });
    expect(top).toMatchObject({
      ok: true,
      entries: [{ user: { login: 'robyn', displayName: 'Robyn' }, amount: 3 }],
    });
    await harness.stop();
  });
});
