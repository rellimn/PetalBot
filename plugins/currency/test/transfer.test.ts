import { describe, expect, it } from 'vitest';
import type { Actor, Viewer } from '@petalbot/sdk';
import { createCurrency, findCurrency } from '../src/currencies.ts';
import { add, balanceOf, historyOf } from '../src/ledger.ts';
import { CurrencyInput, MAX_AMOUNT } from '../src/model.ts';
import {
  applyImport,
  exportFile,
  exportFileName,
  ImportPreviews,
  type PreviewDeps,
} from '../src/transfer.ts';
import { addUnclaimed, listUnclaimed } from '../src/unclaimed.ts';
import { eq } from 'drizzle-orm';
import { balances } from '../src/db/schema.ts';
import { openDb } from './db.ts';

const viewer = (id: string, login: string): Viewer => ({
  id,
  login,
  displayName: login.toUpperCase(),
  platform: 'twitch',
  connection: 'twitch:robin',
});
const known = new Map(
  [viewer('1', 'robin'), viewer('2', 'kim'), viewer('3', 'sam')].map((v) => [v.login, v]),
);
const mod: Actor = { kind: 'user', user: { id: 'u-mod', name: 'mia', role: 'mod' } };

function fakes(overrides: Partial<PreviewDeps> = {}) {
  const calls: string[][] = [];
  let clock = 1_000;
  const deps: PreviewDeps = {
    connections: () => Promise.resolve([{ id: 'twitch:robin', platform: 'twitch' }]),
    findViewers: (_connection, names) => {
      calls.push([...names]);
      return Promise.resolve({
        kind: 'found',
        viewers: names.flatMap((name) => {
          const found = known.get(name.toLowerCase());
          return found === undefined ? [] : [found];
        }),
      });
    },
    now: () => clock,
    ...overrides,
  };
  return {
    deps,
    calls,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

const setup = () => {
  const db = openDb();
  const made = createCurrency(
    db,
    CurrencyInput.parse({ name: 'Petals', singular: 'petal', plural: 'petals' }),
    0,
  );
  if (!made.ok) throw new Error('taken');
  return { db, petals: made.id };
};

async function preview(previews: ImportPreviews, balances: unknown[]) {
  const id = previews.start('c', balances);
  await previews.settled(id);
  return id;
}

describe('import preview', () => {
  it('counts matched, unclaimed, skipped and invalid', async () => {
    const previews = new ImportPreviews(fakes().deps);
    const id = await preview(previews, [
      { platform: 'twitch', id: '9', login: 'x', amount: 5 },
      { platform: 'twitch', id: '8', amount: 6 },
      { platform: 'twitch', login: 'robin', amount: 7 },
      { platform: 'twitch', login: 'Kim', amount: 8 },
      { platform: 'twitch', login: 'gone', amount: 9 },
      { platform: 'twitch', login: 'bad', amount: -1 },
      { platform: 'twitch', amount: 3 },
      { platform: 'twitch', login: 'zero', amount: 0 },
    ]);
    const ready = previews.get(id);
    expect(ready).toMatchObject({
      phase: 'ready',
      matched: 4,
      unclaimed: 1,
      skipped: 0,
      invalid: 2,
    });
    expect(ready?.phase === 'ready' ? ready.invalidLines : []).toEqual([
      'Entry 6: amount must be a whole number from 0 to 9,007,199,254,740,991',
      'Entry 7: needs an id or a login',
    ]);
  });

  it('one viewer twice is one balance', async () => {
    const previews = new ImportPreviews(fakes().deps);
    const id = await preview(previews, [
      { platform: 'twitch', id: '2', login: 'kim', amount: 5 },
      { platform: 'twitch', login: 'KIM', amount: 6 },
    ]);
    expect(previews.get(id)).toMatchObject({ phase: 'ready', matched: 1 });
    const plan = previews.plan(id);
    expect([...(plan?.balances.values() ?? [])].map((b) => [b.viewer.id, b.amount])).toEqual([
      ['2', 11],
    ]);
  });

  it('an id wins over a stale login', async () => {
    const { deps, calls } = fakes();
    const previews = new ImportPreviews(deps);
    const id = await preview(previews, [{ platform: 'twitch', id: '77', login: 'kim', amount: 5 }]);
    expect(calls).toEqual([]);
    expect([...(previews.plan(id)?.balances.values() ?? [])][0]?.viewer).toMatchObject({
      id: '77',
      login: 'kim',
      connection: 'twitch:robin',
    });
  });

  it('skip below leaves small balances out without a new lookup', async () => {
    const { deps, calls } = fakes();
    const previews = new ImportPreviews(deps);
    const id = await preview(previews, [
      { platform: 'twitch', login: 'robin', amount: 70 },
      { platform: 'twitch', login: 'kim', amount: 10 },
      { platform: 'twitch', login: 'gone', amount: 20 },
    ]);
    expect(previews.get(id, 50)).toMatchObject({ matched: 1, unclaimed: 0, skipped: 2 });
    expect(calls).toHaveLength(1);
  });

  it('looks names up in batches and reports progress', async () => {
    const seen: unknown[] = [];
    const { deps, calls } = fakes();
    const previews = new ImportPreviews({
      ...deps,
      findViewers: async (connection, names) => {
        seen.push(previews.get(started));
        return await deps.findViewers(connection, names);
      },
    });
    const names = Array.from({ length: 1200 }, (_, i) => ({
      platform: 'twitch',
      login: `v${String(i)}`,
      amount: 1,
    }));
    const started = previews.start('c', names);
    await previews.settled(started);
    expect(calls.map((batch) => batch.length)).toEqual([500, 500, 200]);
    expect(seen).toEqual([
      { phase: 'looking-up', done: 0, total: 1200, platform: 'twitch' },
      { phase: 'looking-up', done: 500, total: 1200, platform: 'twitch' },
      { phase: 'looking-up', done: 1000, total: 1200, platform: 'twitch' },
    ]);
  });

  it('progress reaches the total', async () => {
    const seen: unknown[] = [];
    const { deps } = fakes();
    const previews = new ImportPreviews({
      ...deps,
      findViewers: async (connection, names) => {
        seen.push(previews.get(started));
        return await deps.findViewers(connection, names);
      },
    });
    const started = previews.start('c', [
      { platform: 'youtube', login: 'sam', amount: 1 },
      { platform: 'twitch', login: 'kim', amount: 1 },
      { platform: 'twitch', login: 'KIM', amount: 2 },
      { platform: 'twitch', login: 'robin', amount: 1 },
    ]);
    await previews.settled(started);
    // The unconnected platform counts as done; one name twice is looked up once.
    expect(seen).toEqual([{ phase: 'looking-up', done: 1, total: 3, platform: 'twitch' }]);
  });

  it('evicted preview stops looking up', async () => {
    const batches: string[][] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    const { deps } = fakes();
    const previews = new ImportPreviews({
      ...deps,
      findViewers: async (connection, names) => {
        batches.push([...names]);
        if (names.includes('v0')) await held;
        return await deps.findViewers(connection, names);
      },
    });
    const names = Array.from({ length: 600 }, (_, i) => ({
      platform: 'twitch',
      login: `v${String(i)}`,
      amount: 1,
    }));
    const first = previews.start('c', names);
    await Promise.resolve();
    const entry = [{ platform: 'twitch', login: 'kim', amount: 5 }];
    for (let i = 0; i < 3; i += 1) await preview(previews, entry);
    expect(previews.get(first)).toBeUndefined();
    release();
    // An evicted preview has no `settled` any more: give its lookups time to go on, if they would.
    await new Promise((done) => setTimeout(done, 20));
    expect(batches.map((batch) => batch.length)).toEqual([500, 1, 1, 1]);
  });

  it('a failed lookup fails the preview', async () => {
    const previews = new ImportPreviews(
      fakes({ findViewers: () => Promise.resolve({ kind: 'failed', message: 'Twitch is down' }) })
        .deps,
    );
    const id = await preview(previews, [{ platform: 'twitch', login: 'kim', amount: 5 }]);
    expect(previews.get(id)).toEqual({ phase: 'failed', message: 'Twitch is down' });
  });

  it('a lookup that throws fails the preview', async () => {
    const previews = new ImportPreviews(
      fakes({ findViewers: () => Promise.reject(new Error('timed out')) }).deps,
    );
    const id = await preview(previews, [{ platform: 'twitch', login: 'kim', amount: 5 }]);
    expect(previews.get(id)).toEqual({
      phase: 'failed',
      message: 'Looking up names failed: timed out',
    });
  });

  it('a platform without lookups leaves its names unclaimed', async () => {
    const previews = new ImportPreviews(
      fakes({ findViewers: () => Promise.resolve({ kind: 'unsupported' }) }).deps,
    );
    const id = await preview(previews, [
      { platform: 'twitch', login: 'kim', amount: 5 },
      { platform: 'youtube', login: 'sam', amount: 6 },
    ]);
    expect(previews.get(id)).toMatchObject({ phase: 'ready', matched: 0, unclaimed: 2 });
  });

  it('previews expire after 10 minutes and only 3 are kept', async () => {
    const { deps, tick } = fakes();
    const previews = new ImportPreviews(deps);
    const entry = [{ platform: 'twitch', login: 'kim', amount: 5 }];
    const first = await preview(previews, entry);
    const second = await preview(previews, entry);
    await preview(previews, entry);
    await preview(previews, entry);
    expect(previews.get(first)).toBeUndefined();
    tick(9 * 60_000);
    expect(previews.get(second)).toBeDefined();
    tick(9 * 60_000);
    expect(previews.get(second)).toBeDefined();
    tick(11 * 60_000);
    expect(previews.get(second)).toBeUndefined();
  });
});

describe('applying an import', () => {
  async function planned(balances: unknown[]) {
    const previews = new ImportPreviews(fakes().deps);
    const id = await preview(previews, balances);
    const plan = previews.plan(id);
    if (plan === undefined) throw new Error('not ready');
    return plan;
  }

  it('add uses the balances at apply time', async () => {
    const { db, petals } = setup();
    const plan = await planned([{ platform: 'twitch', login: 'kim', amount: 10 }]);
    add(db, { currency: petals, actor: mod, viewer: viewer('2', 'kim'), amount: 5 }, 1);
    const applied = applyImport(db, plan, { currency: petals, mode: 'add', actor: mod }, 2);
    expect(applied).toEqual({ ok: true, imported: 1 });
    expect(balanceOf(db, petals, 'twitch', '2')).toBe(15);
    expect(historyOf(db, petals, 'twitch', '2', undefined, 1).entries[0]).toMatchObject({
      kind: 'import',
      delta: 10,
      actor: mod,
    });
  });

  it('keeps the names the bot already knows', async () => {
    const { db, petals } = setup();
    const seeds = createCurrency(
      db,
      CurrencyInput.parse({ name: 'Seeds', singular: 'seed', plural: 'seeds' }),
      0,
    );
    if (!seeds.ok) throw new Error('taken');
    add(db, { currency: petals, actor: mod, viewer: viewer('2', 'kim'), amount: 5 }, 1);
    add(db, { currency: seeds.id, actor: mod, viewer: viewer('3', 'sam'), amount: 5 }, 1);
    const plan = await planned([
      { platform: 'twitch', id: '2', login: 'oldkim', amount: 1 },
      { platform: 'twitch', id: '3', amount: 1 },
      { platform: 'twitch', id: '4', login: 'newbie', displayName: 'Newbie', amount: 1 },
    ]);
    applyImport(db, plan, { currency: petals, mode: 'add', actor: mod }, 2);
    const names = db
      .select({ id: balances.userId, login: balances.login, name: balances.displayName })
      .from(balances)
      .where(eq(balances.currencyId, petals))
      .all()
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(names).toEqual([
      { id: '2', login: 'kim', name: 'KIM' },
      { id: '3', login: 'sam', name: 'SAM' },
      { id: '4', login: 'newbie', name: 'Newbie' },
    ]);
  });

  it('replace clears balances and unclaimed rows first, with history', async () => {
    const { db, petals } = setup();
    add(db, { currency: petals, actor: mod, viewer: viewer('1', 'robin'), amount: 40 }, 1);
    add(db, { currency: petals, actor: mod, viewer: viewer('2', 'kim'), amount: 5 }, 1);
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'old', amount: 3 }], 1);
    const plan = await planned([
      { platform: 'twitch', login: 'kim', amount: 10 },
      { platform: 'twitch', login: 'gone', amount: 2 },
    ]);
    applyImport(db, plan, { currency: petals, mode: 'replace', actor: mod }, 2);
    expect(balanceOf(db, petals, 'twitch', '1')).toBe(0);
    expect(balanceOf(db, petals, 'twitch', '2')).toBe(10);
    expect(historyOf(db, petals, 'twitch', '1', undefined, 1).entries[0]).toMatchObject({
      kind: 'import',
      delta: -40,
    });
    expect(listUnclaimed(db, petals, undefined, 10).entries.map((row) => row.login)).toEqual([
      'gone',
    ]);
  });

  it('skips small balances when asked', async () => {
    const { db, petals } = setup();
    const plan = await planned([
      { platform: 'twitch', login: 'kim', amount: 10 },
      { platform: 'twitch', login: 'robin', amount: 100 },
    ]);
    const applied = applyImport(
      db,
      plan,
      { currency: petals, mode: 'add', actor: mod, skipBelow: 50 },
      2,
    );
    expect(applied).toEqual({ ok: true, imported: 1 });
    expect(balanceOf(db, petals, 'twitch', '2')).toBe(0);
  });

  it('an import past the maximum writes nothing', async () => {
    const { db, petals } = setup();
    add(db, { currency: petals, actor: mod, viewer: viewer('2', 'kim'), amount: MAX_AMOUNT }, 1);
    const plan = await planned([
      { platform: 'twitch', login: 'robin', amount: 1 },
      { platform: 'twitch', login: 'kim', amount: 1 },
    ]);
    expect(applyImport(db, plan, { currency: petals, mode: 'add', actor: mod }, 2)).toEqual({
      ok: false,
      error: 'too-large',
      viewer: 'KIM',
    });
    expect(balanceOf(db, petals, 'twitch', '1')).toBe(0);
  });
});

describe('export', () => {
  it('lists balances, then unclaimed ones', () => {
    const { db, petals } = setup();
    add(db, { currency: petals, actor: mod, viewer: viewer('2', 'kim'), amount: 5 }, 1);
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'old', amount: 3 }], 1);
    const currency = findCurrency(db, petals);
    if (currency === undefined) throw new Error('gone');
    expect(exportFile(db, currency)).toEqual({
      format: 'petalbot-currency',
      version: 1,
      currency: { name: 'Petals', singular: 'petal', plural: 'petals', group: null },
      balances: [
        { platform: 'twitch', id: '2', login: 'kim', displayName: 'KIM', amount: 5 },
        { platform: 'twitch', login: 'old', amount: 3 },
      ],
    });
  });

  it('names the file after the currency and the day', () => {
    expect(exportFileName('Spring Petals/2026', Date.UTC(2026, 10, 6, 12))).toBe(
      'Spring Petals-2026-2026-11-06.json',
    );
  });
});
