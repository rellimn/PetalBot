import { describe, expect, it } from 'vitest';
import type { Actor, Viewer } from '@petalbot/sdk';
import { createCurrency, setArchived } from '../src/currencies.ts';
import { history } from '../src/db/schema.ts';
import {
  add,
  balanceOf,
  balancesOf,
  historyOf,
  payWatching,
  prune,
  remove,
  setBalance,
  spend,
  topOf,
  touchViewer,
  transfer,
  viewerCurrencies,
} from '../src/ledger.ts';
import { CurrencyInput, MAX_AMOUNT } from '../src/model.ts';
import { openDb } from './db.ts';

const viewer = (id: string, login = `v${id}`): Viewer => ({
  id,
  login,
  displayName: login.toUpperCase(),
  platform: 'twitch',
  connection: 'twitch:robin',
});
const robin = viewer('1', 'robin');
const kim = viewer('2', 'kim');
const actor: Actor = { kind: 'plugin', pluginId: 'games' };

const setup = () => {
  const db = openDb();
  const made = createCurrency(
    db,
    CurrencyInput.parse({ name: 'Petals', singular: 'petal', plural: 'petals' }),
    0,
  );
  if (!made.ok) throw new Error('taken');
  const op = { currency: made.id, actor };
  return { db, id: made.id, op };
};
const entries = (db: ReturnType<typeof openDb>) => db.select().from(history).all();

describe('ledger', () => {
  it('adds to a new viewer from 0', () => {
    const { db, id, op } = setup();
    const added = add(db, { ...op, viewer: robin, amount: 5 }, 10);
    expect(added).toEqual({
      ok: true,
      balance: 5,
      changes: [{ currency: id, user: robin, before: 0, after: 5, delta: 5, kind: 'add', actor }],
    });
    expect(balanceOf(db, id, 'twitch', '1')).toBe(5);
    expect(balanceOf(db, id, 'twitch', '9')).toBe(0);
    expect(entries(db)).toMatchObject([{ delta: 5, after: 5, kind: 'add', kept: false, at: 10 }]);
  });

  it('spend refuses more than the balance', () => {
    const { db, op } = setup();
    add(db, { ...op, viewer: robin, amount: 200 }, 0);
    expect(spend(db, { ...op, viewer: robin, amount: 300 }, 0)).toEqual({
      ok: false,
      error: 'not-enough',
      balance: 200,
    });
    expect(entries(db)).toHaveLength(1);
  });

  it("two spends can't both pass", async () => {
    const { db, id, op } = setup();
    add(db, { ...op, viewer: robin, amount: 300 }, 0);
    const both = await Promise.all([
      Promise.resolve().then(() => spend(db, { ...op, viewer: robin, amount: 200 }, 1)),
      Promise.resolve().then(() => spend(db, { ...op, viewer: robin, amount: 200 }, 1)),
    ]);
    expect(both.map((result) => result.ok).sort()).toEqual([false, true]);
    expect(balanceOf(db, id, 'twitch', '1')).toBe(100);
    expect(entries(db).filter((entry) => entry.kind === 'spend')).toHaveLength(1);
  });

  it('add past the maximum is too-large and writes nothing', () => {
    const { db, id, op } = setup();
    setBalance(db, { ...op, viewer: robin, amount: MAX_AMOUNT - 1 }, 0);
    expect(add(db, { ...op, viewer: robin, amount: 2 }, 0)).toEqual({
      ok: false,
      error: 'too-large',
    });
    expect(balanceOf(db, id, 'twitch', '1')).toBe(MAX_AMOUNT - 1);
    expect(entries(db)).toHaveLength(1);
  });

  it('setBalance refuses when the balance differs from expected', () => {
    const { db, id, op } = setup();
    add(db, { ...op, viewer: robin, amount: 10 }, 0);
    expect(setBalance(db, { ...op, viewer: robin, amount: 3, expected: 5 }, 0)).toEqual({
      ok: false,
      error: 'changed',
      balance: 10,
    });
    expect(balanceOf(db, id, 'twitch', '1')).toBe(10);
    expect(entries(db)).toHaveLength(1);
  });

  it('setBalance with the right expected writes', () => {
    const { db, id, op } = setup();
    add(db, { ...op, viewer: robin, amount: 10 }, 0);
    expect(setBalance(db, { ...op, viewer: robin, amount: 3, expected: 10 }, 0)).toMatchObject({
      ok: true,
      balance: 3,
    });
    expect(balanceOf(db, id, 'twitch', '1')).toBe(3);
  });

  it('transfer to a full balance changes neither side', () => {
    const { db, id, op } = setup();
    add(db, { ...op, viewer: robin, amount: 10 }, 0);
    setBalance(db, { ...op, viewer: kim, amount: MAX_AMOUNT }, 0);
    const moved = transfer(db, { ...op, from: robin, to: kim, amount: 5 }, 0);
    expect(moved).toEqual({ ok: false, error: 'too-large' });
    expect(balanceOf(db, id, 'twitch', '1')).toBe(10);
    expect(entries(db)).toHaveLength(2);
  });

  it('transfers both sides with two entries', () => {
    const { db, id, op } = setup();
    add(db, { ...op, viewer: robin, amount: 10 }, 0);
    const moved = transfer(db, { ...op, from: robin, to: kim, amount: 4 }, 0);
    expect(moved).toMatchObject({ ok: true, from: 6, to: 4 });
    if (!moved.ok) throw new Error('refused');
    expect(moved.changes.map((c) => [c.user.id, c.kind, c.delta, c.after])).toEqual([
      ['1', 'transfer-out', -4, 6],
      ['2', 'transfer-in', 4, 4],
    ]);
    expect(balanceOf(db, id, 'twitch', '2')).toBe(4);
    expect(transfer(db, { ...op, from: robin, to: kim, amount: 7 }, 0)).toEqual({
      ok: false,
      error: 'not-enough',
      balance: 6,
    });
  });

  it('transfer to yourself is same-viewer', () => {
    const { db, op } = setup();
    add(db, { ...op, viewer: robin, amount: 10 }, 0);
    const renamed = { ...robin, login: 'robin2' };
    expect(transfer(db, { ...op, from: robin, to: renamed, amount: 1 }, 0)).toEqual({
      ok: false,
      error: 'same-viewer',
    });
  });

  it('remove clamps at 0', () => {
    const { db, id, op } = setup();
    add(db, { ...op, viewer: robin, amount: 200 }, 0);
    const removed = remove(db, { ...op, viewer: robin, amount: 500, keep: true }, 0);
    expect(removed).toMatchObject({
      ok: true,
      balance: 0,
      changes: [{ delta: -200, kind: 'spend' }],
    });
    expect(balanceOf(db, id, 'twitch', '1')).toBe(0);
    expect(entries(db).at(-1)).toMatchObject({ delta: -200, kept: true });
  });

  it('set to the same amount writes nothing', () => {
    const { db, op } = setup();
    setBalance(db, { ...op, viewer: robin, amount: 7 }, 0);
    expect(setBalance(db, { ...op, viewer: robin, amount: 7 }, 0)).toEqual({
      ok: true,
      balance: 7,
      changes: [],
    });
    expect(entries(db)).toHaveLength(1);
  });

  it('top skips zero and orders ties by who got there first', () => {
    const { db, id, op } = setup();
    add(db, { ...op, viewer: kim, amount: 50 }, 1);
    add(db, { ...op, viewer: robin, amount: 50 }, 2);
    add(db, { ...op, viewer: viewer('3'), amount: 90 }, 3);
    setBalance(db, { ...op, viewer: viewer('4'), amount: 0 }, 4);
    add(db, { ...op, viewer: viewer('5'), amount: 1 }, 5);
    spend(db, { ...op, viewer: viewer('5'), amount: 1 }, 6);
    expect(topOf(db, id, 10).map((entry) => [entry.rank, entry.user.id, entry.amount])).toEqual([
      [1, '3', 90],
      [2, '2', 50],
      [3, '1', 50],
    ]);
    expect(topOf(db, id, 1)).toHaveLength(1);
  });

  it('history pages newest first', () => {
    const { db, id, op } = setup();
    for (let i = 1; i <= 5; i++)
      add(db, { ...op, viewer: robin, amount: i, reason: `r${String(i)}` }, i);
    const first = historyOf(db, id, 'twitch', '1', undefined, 2);
    expect(first.entries.map((entry) => entry.delta)).toEqual([5, 4]);
    expect(first.more).toBe(true);
    expect(first.entries[0]).toMatchObject({ kind: 'add', actor, reason: 'r5', at: 5, after: 15 });
    const next = historyOf(db, id, 'twitch', '1', first.entries[1]?.id, 10);
    expect(next.entries.map((entry) => entry.delta)).toEqual([3, 2, 1]);
    expect(next.more).toBe(false);
  });

  it('prune keeps kept entries', () => {
    const { db, op } = setup();
    add(db, { ...op, viewer: robin, amount: 1 }, 100);
    add(db, { ...op, viewer: robin, amount: 2, keep: true }, 100);
    add(db, { ...op, viewer: robin, amount: 3 }, 300);
    expect(prune(db, 200)).toBe(1);
    expect(entries(db).map((entry) => entry.delta)).toEqual([2, 3]);
  });

  it('touchViewer updates names in every currency', () => {
    const { db, id, op } = setup();
    const other = createCurrency(
      db,
      CurrencyInput.parse({ name: 'Seeds', singular: 's', plural: 's' }),
      0,
    );
    if (!other.ok) throw new Error('taken');
    add(db, { ...op, viewer: robin, amount: 1 }, 0);
    add(db, { ...op, currency: other.id, viewer: robin, amount: 1 }, 0);
    const renamed = { ...robin, login: 'robyn', displayName: 'Robyn', connection: 'twitch:other' };
    touchViewer(db, renamed);
    expect(topOf(db, id, 1)[0]?.user).toEqual(renamed);
    expect(topOf(db, other.id, 1)[0]?.user).toEqual(renamed);
  });

  it('watching rolls up into one entry per show', () => {
    const { db, id } = setup();
    const watch = { kind: 'plugin', pluginId: 'currency' } as const;
    const pay = (showId: string, amount: number, now: number) =>
      payWatching(
        db,
        { currency: id, showId, actor: watch, payments: [{ viewer: robin, amount }] },
        now,
      );
    expect(pay('s1', 10, 1).changes).toEqual([
      {
        currency: id,
        user: robin,
        before: 0,
        after: 10,
        delta: 10,
        kind: 'watching',
        actor: watch,
      },
    ]);
    pay('s1', 15, 2);
    pay('s2', 5, 3);
    expect(entries(db).map((e) => [e.showId, e.delta, e.after, e.at, e.kind])).toEqual([
      ['s1', 25, 25, 2, 'watching'],
      ['s2', 5, 30, 3, 'watching'],
    ]);
    expect(balanceOf(db, id, 'twitch', '1')).toBe(30);
  });

  it('skips a viewer who would pass the maximum', () => {
    const { db, id, op } = setup();
    setBalance(db, { ...op, viewer: robin, amount: MAX_AMOUNT }, 0);
    const paid = payWatching(
      db,
      {
        currency: id,
        showId: 's1',
        actor,
        payments: [
          { viewer: robin, amount: 1 },
          { viewer: kim, amount: 1 },
        ],
      },
      1,
    );
    expect(paid.skipped).toEqual([robin]);
    expect(paid.changes.map((c) => c.user.id)).toEqual(['2']);
    expect(balanceOf(db, id, 'twitch', '1')).toBe(MAX_AMOUNT);
  });
});

describe('pages', () => {
  const five = () => {
    const { db, id, op } = setup();
    const people = [
      viewer('1', 'robin'),
      viewer('2', 'otto'),
      viewer('3', 'kim'),
      viewer('4', 'lotte'),
      viewer('5', 'sam'),
    ];
    people.forEach((person, index) => {
      add(db, { ...op, viewer: person, amount: 50 - index * 10 }, index);
    });
    return { db, id, op };
  };

  it('ranks the whole currency while filtered', () => {
    const { db, id } = five();
    const page = balancesOf(db, id, 'ot', 50);
    expect(page.entries.map((row) => [row.rank, row.user.login])).toEqual([
      [2, 'otto'],
      [4, 'lotte'],
    ]);
  });

  it('hides zero balances', () => {
    const { db, id, op } = five();
    setBalance(db, { ...op, viewer: viewer('5', 'sam'), amount: 0 }, 9);
    expect(balancesOf(db, id, undefined, 50).entries.map((row) => row.user.login)).not.toContain(
      'sam',
    );
  });

  it('search finds Ä with ä', () => {
    const { db, id, op } = five();
    add(db, { ...op, viewer: { ...viewer('6', 'oesi'), displayName: 'ÖSI' }, amount: 1 }, 9);
    expect(balancesOf(db, id, 'ösi', 50).entries.map((row) => row.user.login)).toEqual(['oesi']);
    expect(balancesOf(db, id, 'Ö', 50).entries.map((row) => [row.rank, row.user.login])).toEqual([
      [6, 'oesi'],
    ]);
  });

  it('balances sorts by name and keeps ranks by amount', () => {
    const { db, id } = five();
    const ranks = (page: ReturnType<typeof balancesOf>) =>
      page.entries.map((row) => [row.rank, row.user.login]);
    expect(ranks(balancesOf(db, id, undefined, 50, 'name', 'asc'))).toEqual([
      [3, 'kim'],
      [4, 'lotte'],
      [2, 'otto'],
      [1, 'robin'],
      [5, 'sam'],
    ]);
    expect(ranks(balancesOf(db, id, 'ot', 50, 'name', 'desc'))).toEqual([
      [2, 'otto'],
      [4, 'lotte'],
    ]);
    expect(ranks(balancesOf(db, id, undefined, 2, 'amount', 'asc'))).toEqual([
      [5, 'sam'],
      [4, 'lotte'],
    ]);
  });

  it('balances sorted by updated pages without duplicates', () => {
    const { db, id, op } = five();
    // Changed at the same time as kim: the rank breaks the tie.
    add(db, { ...op, viewer: viewer('6', 'ada'), amount: 5 }, 2);
    const first = balancesOf(db, id, undefined, 2, 'updated', 'desc');
    const more = balancesOf(db, id, undefined, 4, 'updated', 'desc');
    expect(first.more).toBe(true);
    expect(first.entries.map((row) => row.user.login)).toEqual(['sam', 'lotte']);
    expect(more.entries.map((row) => row.user.login)).toEqual(['sam', 'lotte', 'kim', 'ada']);
    expect(
      balancesOf(db, id, undefined, 50, 'updated', 'asc').entries.map((row) => row.user.login),
    ).toEqual(['robin', 'otto', 'kim', 'ada', 'lotte', 'sam']);
  });

  it('counts holders and the total of the whole currency', () => {
    const { db, id } = five();
    expect(balancesOf(db, id, 'kim', 1)).toMatchObject({ holders: 5, total: 150, more: false });
    expect(balancesOf(db, id, undefined, 2)).toMatchObject({ more: true });
  });

  it('lists other currencies without archived and zero ones', () => {
    const { db, id, op } = setup();
    const make = (name: string) => {
      const made = createCurrency(
        db,
        CurrencyInput.parse({ name, singular: name, plural: name }),
        0,
      );
      if (!made.ok) throw new Error('taken');
      return made.id;
    };
    const seeds = make('Seeds');
    const old = make('Old');
    const empty = make('Empty');
    add(db, { ...op, viewer: robin, amount: 3 }, 1);
    add(db, { ...op, currency: seeds, viewer: robin, amount: 4 }, 1);
    add(db, { ...op, currency: old, viewer: robin, amount: 5 }, 1);
    setBalance(db, { ...op, currency: empty, viewer: robin, amount: 0 }, 1);
    setArchived(db, old, true, 2);
    expect(viewerCurrencies(db, 'twitch', robin.id)).toEqual([
      { currency: id, name: 'Petals', amount: 3 },
      { currency: seeds, name: 'Seeds', amount: 4 },
    ]);
  });

  it('pays nothing into an archived currency', () => {
    const { db, id } = setup();
    setArchived(db, id, true, 1);
    const paid = payWatching(
      db,
      { currency: id, showId: 's1', actor, payments: [{ viewer: robin, amount: 5 }] },
      2,
    );
    expect(paid.changes).toEqual([]);
    expect(balanceOf(db, id, 'twitch', robin.id)).toBe(0);
  });
});
