import { describe, expect, it } from 'vitest';
import type { Viewer } from '@petalbot/sdk';
import type { ChatMessage } from '@petalbot-plugin/chat/contract';
import type { StoredCurrency } from '../src/currencies.ts';
import { Chatters, Earner, nextBoundary, type EarnerDeps, type Payment } from '../src/earning.ts';
import { Earning } from '../src/model.ts';

const MIN = 60_000;
const CONN = 'twitch:robin';

const viewer = (id: string, login = `v${id}`, connection = CONN): Viewer => ({
  id,
  login,
  displayName: login,
  platform: connection.split(':')[0] ?? 'twitch',
  connection,
});

const currency = (patch: Partial<StoredCurrency> = {}, earning = {}): StoredCurrency => ({
  id: 'c1',
  name: 'Petals',
  singular: 'petal',
  plural: 'petals',
  group: null,
  gifts: true,
  modsAdjust: false,
  archived: false,
  earning: Earning.parse({ enabled: true, amount: 10, minutes: 5, ...earning }),
  ...patch,
});

const message = (who: Viewer, subscriber = false, fromBot = false): ChatMessage => ({
  id: `m-${who.id}`,
  source: { platform: who.platform, connection: who.connection },
  user: {
    id: who.id,
    login: who.login,
    displayName: who.displayName,
    badges: { broadcaster: false, moderator: false, vip: false, subscriber },
  },
  text: 'hi',
  fromBot,
  timestamp: 0,
});

type Present = Awaited<ReturnType<EarnerDeps['present']>>;

interface World {
  now: number;
  live: string[];
  showId: string;
  present: Record<string, Present | 'throw'>;
  currencies: StoredCurrency[];
  bots: Map<string, string>;
  ignore: Set<string>;
  paid: { currency: string; showId: string; payments: Payment[] }[];
  warnings: string[];
}

const setup = (patch: Partial<World> = {}) => {
  const world: World = {
    now: 0,
    live: [CONN],
    showId: 's1',
    present: { [CONN]: { ok: true, viewers: [viewer('1'), viewer('2')] } },
    currencies: [currency()],
    bots: new Map(),
    ignore: new Set(),
    paid: [],
    warnings: [],
    ...patch,
  };
  const chatters = new Chatters();
  const deps: EarnerDeps = {
    show: () => Promise.resolve({ id: world.showId, startedAt: 0, live: world.live }),
    present: (connection) => {
      const answer = world.present[connection] ?? {
        ok: false,
        reason: 'unsupported',
        error: { code: 'unsupported-capability', capability: 'presentViewers' },
      };
      return answer === 'throw'
        ? Promise.reject(new Error('boom'))
        : Promise.resolve(answer as Present);
    },
    bots: () => Promise.resolve(world.bots),
    currencies: () => world.currencies,
    ignore: () => Promise.resolve(world.ignore),
    pay: (id, showId, payments) => {
      world.paid.push({ currency: id, showId, payments });
    },
    warn: (text) => {
      world.warnings.push(text);
    },
    now: () => world.now,
    chatters,
  };
  const earner = new Earner(deps);
  const at = async (minutes: number) => {
    world.now = minutes * MIN;
    await earner.tick();
  };
  const amounts = () =>
    world.paid.map((paid) => Object.fromEntries(paid.payments.map((p) => [p.viewer.id, p.amount])));
  return { world, earner, chatters, at, amounts, deps };
};

describe('nextBoundary', () => {
  it('is the first boundary strictly after now', () => {
    expect(nextBoundary(0, 5, 0)).toBe(5 * MIN);
    expect(nextBoundary(0, 5, 4 * MIN)).toBe(5 * MIN);
    expect(nextBoundary(0, 5, 5 * MIN)).toBe(10 * MIN);
    expect(nextBoundary(1000, 1, 1000 + 59_999)).toBe(1000 + MIN);
    // A show that starts in the future (clock skew) still pays one period after its start.
    expect(nextBoundary(10 * MIN, 5, 0)).toBe(15 * MIN);
  });
});

describe('earning', () => {
  it('pays every present viewer at each boundary', async () => {
    const { at, amounts } = setup();
    await at(1);
    await at(4);
    expect(amounts()).toEqual([]);
    await at(5);
    expect(amounts()).toEqual([{ 1: 10, 2: 10 }]);
    await at(9);
    await at(10);
    expect(amounts()).toHaveLength(2);
  });

  it("doesn't pay during the grace period", async () => {
    const { world, at, amounts } = setup();
    await at(1);
    world.live = [];
    await at(5);
    expect(amounts()).toEqual([]);
    world.live = [CONN];
    await at(6);
    // The boundary passed while offline; the next one pays.
    await at(10);
    expect(amounts()).toHaveLength(1);
  });

  it('a restart re-aligns without paying twice', async () => {
    const first = setup();
    await first.at(1);
    await first.at(5);
    expect(first.amounts()).toHaveLength(1);
    const again = setup();
    await again.at(7);
    expect(again.amounts()).toEqual([]);
    await again.at(10);
    expect(again.amounts()).toHaveLength(1);
  });

  it('a new show starts over', async () => {
    const { world, at } = setup();
    await at(1);
    await at(5);
    world.showId = 's2';
    await at(6);
    await at(10);
    expect(world.paid.map((paid) => paid.showId)).toEqual(['s1', 's2']);
  });

  it('adds the chatter and subscriber bonuses', async () => {
    const { world, at, amounts, chatters } = setup({
      currencies: [currency({}, { chatterBonus: 5, subscriberBonus: 100 })],
    });
    world.present[CONN] = {
      ok: true,
      viewers: [viewer('1'), { ...viewer('2'), subscriber: true }, viewer('3')],
    };
    await at(1);
    world.now = 2 * MIN;
    chatters.seen(message(viewer('1')), world.now);
    // Chatted too long ago for a 5 minute currency.
    chatters.seen(message(viewer('3'), true), -10 * MIN);
    await at(5);
    expect(amounts()).toEqual([{ 1: 15, 2: 110, 3: 110 }]);
  });

  it('falls back to active chatters when presence is denied and warns once per show', async () => {
    const { world, at, amounts, chatters } = setup();
    world.present[CONN] = {
      ok: false,
      reason: 'forbidden',
      error: { code: 'permission-denied' },
    } as unknown as Present;
    await at(1);
    chatters.seen(message(viewer('7')), 3 * MIN);
    chatters.seen(message(viewer('8')), -1 * MIN);
    await at(5);
    await at(10);
    expect(amounts()).toEqual([{ 7: 10 }]);
    expect(world.warnings).toHaveLength(1);
    world.present[CONN] = 'throw';
    world.showId = 's2';
    await at(11);
    await at(15);
    expect(world.warnings).toHaveLength(2);
  });

  it('pays an active chatter the viewer list misses', async () => {
    const { at, amounts, chatters } = setup({
      currencies: [currency({}, { chatterBonus: 5 })],
    });
    await at(1);
    chatters.seen(message(viewer('7')), 3 * 60_000);
    await at(5);
    expect(amounts()).toEqual([{ 1: 10, 2: 10, 7: 15 }]);
  });

  it('uses active chatters where the platform has no viewer list', async () => {
    const { world, at, amounts, chatters } = setup();
    world.present = {};
    await at(1);
    chatters.seen(message(viewer('7')), 2 * MIN);
    await at(5);
    expect(amounts()).toEqual([{ 7: 10 }]);
    expect(world.warnings).toEqual([]);
  });

  it('never pays the bot or ignored names', async () => {
    const { world, at, amounts, chatters } = setup();
    world.present[CONN] = {
      ok: true,
      viewers: [viewer('1'), viewer('b', 'petalbot'), viewer('3', 'StreamElements')],
    };
    world.bots.set(CONN, 'b');
    world.ignore.add('streamelements');
    chatters.seen(message(viewer('b', 'petalbot'), false, true), 0);
    await at(1);
    await at(5);
    expect(amounts()).toEqual([{ 1: 10 }]);
  });

  it("another connection's bot does not earn", async () => {
    const other = 'twitch:other';
    const { world, at, amounts } = setup();
    world.live = [CONN, other];
    world.bots.set(CONN, 'b1');
    world.bots.set(other, 'b2');
    world.present[CONN] = { ok: true, viewers: [viewer('1'), viewer('b2', 'otherbot')] };
    world.present[other] = { ok: true, viewers: [viewer('b1', 'petalbot', other)] };
    await at(1);
    await at(5);
    expect(amounts()).toEqual([{ 1: 10 }]);
  });

  it('counts a viewer on two connections once', async () => {
    const other = 'twitch:other';
    const { world, at, amounts } = setup();
    world.live = [CONN, other];
    world.present[other] = {
      ok: true,
      viewers: [viewer('1', 'v1', other), viewer('9', 'v9', other)],
    };
    await at(1);
    await at(5);
    expect(amounts()).toEqual([{ 1: 10, 2: 10, 9: 10 }]);
  });

  it('stops paying an archived or disabled currency', async () => {
    const { world, at, amounts } = setup({
      currencies: [currency(), currency({ id: 'c2' }), currency({ id: 'c3' }, { enabled: false })],
    });
    await at(1);
    world.currencies = [currency(), currency({ id: 'c2', archived: true })];
    await at(5);
    expect(world.paid.map((paid) => paid.currency)).toEqual(['c1']);
    expect(amounts()).toHaveLength(1);
  });

  it('a changed interval re-aligns', async () => {
    const { world, at } = setup();
    await at(1);
    world.currencies = [currency({}, { minutes: 2 })];
    await at(2);
    await at(4);
    expect(world.paid).toHaveLength(1);
  });
});
