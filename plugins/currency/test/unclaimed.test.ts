import { describe, expect, it } from 'vitest';
import type { Actor, Viewer } from '@petalbot/sdk';
import { createCurrency, setArchived } from '../src/currencies.ts';
import { add, balanceOf, historyOf } from '../src/ledger.ts';
import { CurrencyInput, MAX_AMOUNT } from '../src/model.ts';
import {
  addUnclaimed,
  assignUnclaimed,
  claimFor,
  listUnclaimed,
  removeUnclaimed,
} from '../src/unclaimed.ts';
import { openDb } from './db.ts';

const kim: Viewer = {
  id: 'u2',
  login: 'kim',
  displayName: 'Kim',
  platform: 'twitch',
  connection: 'twitch:robin',
};
const plugin: Actor = { kind: 'plugin', pluginId: 'currency' };
const mod: Actor = { kind: 'user', user: { id: 'u-mod', name: 'mia', role: 'mod' } };

const setup = () => {
  const db = openDb();
  const make = (name: string) => {
    const made = createCurrency(
      db,
      CurrencyInput.parse({ name, singular: name, plural: `${name}s` }),
      0,
    );
    if (!made.ok) throw new Error('taken');
    return made.id;
  };
  return { db, petals: make('Petals'), seeds: make('Seeds') };
};

describe('unclaimed balances', () => {
  it('a first chat claims every currency', () => {
    const { db, petals, seeds } = setup();
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'kim', amount: 50 }], 1);
    addUnclaimed(db, seeds, [{ platform: 'twitch', login: 'kim', amount: 7 }], 1);
    const claimed = claimFor(db, kim, plugin, 2);
    expect(claimed.changes.map((change) => [change.currency, change.delta, change.kind])).toEqual(
      expect.arrayContaining([
        [petals, 50, 'claim'],
        [seeds, 7, 'claim'],
      ]),
    );
    expect(balanceOf(db, petals, 'twitch', 'u2')).toBe(50);
    expect(historyOf(db, petals, 'twitch', 'u2', undefined, 5).entries[0]).toMatchObject({
      kind: 'claim',
      delta: 50,
    });
    expect(listUnclaimed(db, petals, undefined, 10).count).toBe(0);
  });

  it('sums rows for the same login', () => {
    const { db, petals } = setup();
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'Kim', amount: 5 }], 1);
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'kim', amount: 6 }], 1);
    expect(listUnclaimed(db, petals, undefined, 10).entries).toMatchObject([
      { platform: 'twitch', login: 'kim', amount: 11 },
    ]);
  });

  it('archived currencies keep their unclaimed rows', () => {
    const { db, petals } = setup();
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'kim', amount: 50 }], 1);
    setArchived(db, petals, true, 1);
    expect(claimFor(db, kim, plugin, 2).changes).toEqual([]);
    expect(listUnclaimed(db, petals, undefined, 10).count).toBe(1);
  });

  it('a claim past the maximum stays unclaimed', () => {
    const { db, petals } = setup();
    add(db, { currency: petals, actor: plugin, viewer: kim, amount: MAX_AMOUNT - 1 }, 1);
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'kim', amount: 5 }], 1);
    const claimed = claimFor(db, kim, plugin, 2);
    expect(claimed.changes).toEqual([]);
    expect(claimed.full).toEqual([petals]);
    expect(balanceOf(db, petals, 'twitch', 'u2')).toBe(MAX_AMOUNT - 1);
    expect(listUnclaimed(db, petals, undefined, 10).count).toBe(1);
  });

  it('matches logins ignoring case', () => {
    const { db, petals } = setup();
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'KIM', amount: 3 }], 1);
    expect(claimFor(db, { ...kim, login: 'Kim' }, plugin, 2).changes).toHaveLength(1);
  });

  it('assign moves it to the chosen viewer', () => {
    const { db, petals } = setup();
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'oldname', amount: 40 }], 1);
    const assigned = assignUnclaimed(
      db,
      { currency: petals, platform: 'twitch', login: 'OldName', viewer: kim, actor: mod },
      2,
    );
    expect(assigned).toMatchObject({ ok: true, balance: 40 });
    const [entry] = historyOf(db, petals, 'twitch', 'u2', undefined, 5).entries;
    expect(entry).toMatchObject({ kind: 'claim', delta: 40, actor: mod });
    expect(listUnclaimed(db, petals, undefined, 10).count).toBe(0);
  });

  it('assign past the maximum is too-large and keeps the row', () => {
    const { db, petals } = setup();
    add(db, { currency: petals, actor: plugin, viewer: kim, amount: MAX_AMOUNT }, 1);
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'oldname', amount: 1 }], 1);
    expect(
      assignUnclaimed(
        db,
        { currency: petals, platform: 'twitch', login: 'oldname', viewer: kim, actor: mod },
        2,
      ),
    ).toEqual({ ok: false, error: 'too-large' });
    expect(listUnclaimed(db, petals, undefined, 10).count).toBe(1);
  });

  it('assign and remove answer a missing row', () => {
    const { db, petals } = setup();
    expect(
      assignUnclaimed(
        db,
        { currency: petals, platform: 'twitch', login: 'nobody', viewer: kim, actor: mod },
        2,
      ),
    ).toEqual({ ok: false, error: 'not-found' });
    expect(removeUnclaimed(db, petals, 'twitch', 'nobody')).toBe(false);
  });

  it('lists with a filter, the count and more', () => {
    const { db, petals } = setup();
    addUnclaimed(
      db,
      petals,
      [
        { platform: 'twitch', login: 'anna', amount: 1 },
        { platform: 'twitch', login: 'bob', amount: 30 },
        { platform: 'twitch', login: 'hannah', amount: 20, displayName: 'Hannah' },
      ],
      1,
    );
    const page = listUnclaimed(db, petals, 'ann', 1);
    expect(page).toMatchObject({ count: 3, matches: 2, more: true });
    expect(page.entries.map((row) => row.login)).toEqual(['hannah']);
  });

  it('unclaimed sorts by name, amount and import time', () => {
    const { db, petals } = setup();
    addUnclaimed(
      db,
      petals,
      [
        { platform: 'twitch', login: 'viewer10', amount: 1 },
        { platform: 'twitch', login: 'bob', amount: 30 },
      ],
      1,
    );
    addUnclaimed(
      db,
      petals,
      [
        { platform: 'twitch', login: 'viewer2', amount: 20 },
        { platform: 'twitch', login: 'anna', amount: 5, displayName: 'Zoe' },
      ],
      2,
    );
    const logins = (sort?: 'name' | 'amount' | 'imported', dir?: 'asc' | 'desc') =>
      listUnclaimed(db, petals, undefined, 10, sort, dir).entries.map((row) => row.login);
    expect(logins('name', 'asc')).toEqual(['anna', 'bob', 'viewer2', 'viewer10']);
    expect(logins('name', 'desc')).toEqual(['viewer10', 'viewer2', 'bob', 'anna']);
    expect(logins('amount', 'asc')).toEqual(['viewer10', 'anna', 'viewer2', 'bob']);
    expect(logins('imported', 'desc')).toEqual(['viewer2', 'anna', 'bob', 'viewer10']);
    expect(logins()).toEqual(['bob', 'viewer2', 'anna', 'viewer10']);
    expect(listUnclaimed(db, petals, 'viewer', 1, 'name', 'asc').entries).toMatchObject([
      { login: 'viewer2' },
    ]);
  });

  it('caps unclaimed sums', () => {
    const { db, petals } = setup();
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'anna', amount: MAX_AMOUNT - 1 }], 1);
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'anna', amount: 5 }], 2);
    expect(listUnclaimed(db, petals, undefined, 10).entries[0]?.amount).toBe(MAX_AMOUNT);
  });

  it('assign refuses another platform', () => {
    const { db, petals } = setup();
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'oldname', amount: 40 }], 1);
    const elsewhere = { ...kim, platform: 'youtube', connection: 'youtube:robin' };
    expect(
      assignUnclaimed(
        db,
        { currency: petals, platform: 'twitch', login: 'oldname', viewer: elsewhere, actor: mod },
        2,
      ),
    ).toEqual({ ok: false, error: 'platform' });
    expect(listUnclaimed(db, petals, undefined, 10).count).toBe(1);
  });

  it('assign keeps the original login', () => {
    const { db, petals } = setup();
    addUnclaimed(db, petals, [{ platform: 'twitch', login: 'oldname', amount: 40 }], 1);
    assignUnclaimed(
      db,
      { currency: petals, platform: 'twitch', login: 'oldname', viewer: kim, actor: mod },
      2,
    );
    const [entry] = historyOf(db, petals, 'twitch', 'u2', undefined, 5).entries;
    expect(entry).toMatchObject({ kind: 'claim', reason: 'Assigned from oldname' });
  });

  it('search finds Ä with ä', () => {
    const { db, petals } = setup();
    addUnclaimed(
      db,
      petals,
      [{ platform: 'twitch', login: 'alex', displayName: 'Älex', amount: 3 }],
      1,
    );
    expect(listUnclaimed(db, petals, 'äl', 10).entries.map((row) => row.login)).toEqual(['alex']);
  });
});
