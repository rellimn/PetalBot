import { describe, expect, it } from 'vitest';
import {
  createCurrency,
  deleteCurrency,
  findCurrency,
  listCurrencies,
  matchCurrency,
  setArchived,
  updateCurrency,
} from '../src/currencies.ts';
import { balances, history } from '../src/db/schema.ts';
import { CurrencyInput } from '../src/model.ts';
import { openDb } from './db.ts';

const input = (name: string, singular = name.toLowerCase(), plural = `${singular}s`) =>
  CurrencyInput.parse({ name, singular, plural });

const created = (
  db: ReturnType<typeof openDb>,
  name: string,
  singular?: string,
  plural?: string,
) => {
  const result = createCurrency(db, input(name, singular, plural), 0);
  if (!result.ok) throw new Error(`${name} is taken`);
  return result.id;
};

describe('currencies', () => {
  it('names are unique ignoring case', () => {
    const db = openDb();
    const petals = created(db, 'Petals');
    expect(createCurrency(db, input('petals'), 0)).toEqual({ ok: false, taken: 'Petals' });
    setArchived(db, petals, true, 1);
    expect(createCurrency(db, input('PETALS'), 0)).toEqual({ ok: false, taken: 'Petals' });
    const seeds = created(db, 'Seeds');
    expect(updateCurrency(db, seeds, input('petals'))).toEqual({ ok: false, taken: 'Petals' });
    expect(updateCurrency(db, seeds, input('Seedlings'))).toEqual({ ok: true });
    expect(updateCurrency(db, petals, input('PETALS'))).toEqual({ ok: true });
    expect(findCurrency(db, petals)?.name).toBe('PETALS');
    expect(updateCurrency(db, 'nope', input('X'))).toEqual({ ok: false, missing: true });
  });

  it('stores an empty group as none', () => {
    const db = openDb();
    const id = created(db, 'Petals');
    updateCurrency(db, id, { ...input('Petals'), group: '  ' });
    expect(findCurrency(db, id)?.group).toBeNull();
  });

  it('lists the others by group and name, archived ones last', () => {
    const db = openDb();
    const fun = createCurrency(db, { ...input('Beans'), group: 'Fun' }, 0);
    const old = created(db, 'Acorns');
    const main = created(db, 'Petals');
    setArchived(db, old, true, 1);
    if (!fun.ok) throw new Error('taken');
    const listed = listCurrencies(db, main);
    expect(listed.map((c) => [c.name, c.archived, c.isDefault])).toEqual([
      ['Petals', false, true],
      ['Beans', false, false],
      ['Acorns', true, false],
    ]);
  });

  it('matches by name, then by label', () => {
    const db = openDb();
    created(db, 'Petals', 'petal', 'petals');
    created(db, 'Seeds', 'seed', 'petal points');
    expect(matchCurrency(db, 'PETALS')).toMatchObject({
      kind: 'found',
      currency: { name: 'Petals' },
    });
    expect(matchCurrency(db, 'seed')).toMatchObject({ kind: 'found', currency: { name: 'Seeds' } });
    expect(matchCurrency(db, 'Petal Points')).toMatchObject({
      kind: 'found',
      currency: { name: 'Seeds' },
    });
    expect(matchCurrency(db, 'petal')).toMatchObject({
      kind: 'found',
      currency: { name: 'Petals' },
    });
    expect(matchCurrency(db, 'beans')).toEqual({ kind: 'none' });
  });

  it('an archived name is reported as archived', () => {
    const db = openDb();
    const id = created(db, 'Petals', 'petal', 'petals');
    setArchived(db, id, true, 1);
    expect(matchCurrency(db, 'petals')).toMatchObject({ kind: 'archived', currency: { id } });
    // Labels of archived currencies don't match.
    expect(matchCurrency(db, 'petal')).toEqual({ kind: 'none' });
  });

  it('deleting removes balances and history', () => {
    const db = openDb();
    const id = created(db, 'Petals');
    const other = created(db, 'Seeds');
    for (const currencyId of [id, other]) {
      db.insert(balances)
        .values({
          currencyId,
          platform: 'twitch',
          userId: 'u1',
          login: 'robin',
          displayName: 'Robin',
          connection: 'twitch:robin',
          amount: 5,
          updatedAt: 0,
        })
        .run();
      db.insert(history)
        .values({
          currencyId,
          platform: 'twitch',
          userId: 'u1',
          delta: 5,
          after: 5,
          kind: 'add',
          actor: { kind: 'plugin', pluginId: 'x' },
          kept: false,
          at: 0,
        })
        .run();
    }
    expect(listCurrencies(db, null).find((c) => c.id === id)?.holders).toBe(1);
    expect(deleteCurrency(db, id)).toBe(true);
    expect(findCurrency(db, id)).toBeUndefined();
    expect(
      db
        .select()
        .from(balances)
        .all()
        .map((row) => row.currencyId),
    ).toEqual([other]);
    expect(
      db
        .select()
        .from(history)
        .all()
        .map((row) => row.currencyId),
    ).toEqual([other]);
    expect(deleteCurrency(db, id)).toBe(false);
  });
});
