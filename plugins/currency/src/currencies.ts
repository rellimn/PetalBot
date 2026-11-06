/**
 * Currencies in the database: synchronous, so every check and write of one call happens in one
 * transaction without anything running in between.
 */
import { randomUUID } from 'node:crypto';
import { eq, gt, sql } from 'drizzle-orm';
import type { PluginDb } from '@petalbot/sdk';
import { balances, currencies, history, unclaimed } from './db/schema.ts';
import { Earning, type Currency, type CurrencyInput } from './model.ts';

export type CurrencyDb = PluginDb<{
  currencies: typeof currencies;
  balances: typeof balances;
  history: typeof history;
  unclaimed: typeof unclaimed;
}>;

/** A currency as stored, without what lists add (default, holders). */
export type StoredCurrency = Omit<Currency, 'isDefault' | 'holders'>;

type Row = typeof currencies.$inferSelect;

const toStored = (row: Row): StoredCurrency => ({
  id: row.id,
  name: row.name,
  singular: row.singular,
  plural: row.plural,
  group: row.group,
  gifts: row.gifts,
  modsAdjust: row.modsAdjust,
  earning: Earning.parse(row.earning),
  archived: row.archivedAt !== null,
});

const columns = (input: CurrencyInput) => ({
  name: input.name,
  nameKey: input.name.toLowerCase(),
  singular: input.singular,
  plural: input.plural,
  group: input.group === null || input.group.trim() === '' ? null : input.group.trim(),
  gifts: input.gifts,
  modsAdjust: input.modsAdjust,
  earning: input.earning,
});

const collator = new Intl.Collator('en', { sensitivity: 'base' });

/** Not archived first, by group (ungrouped first) and name; archived ones last by name. */
const byListOrder = (a: StoredCurrency, b: StoredCurrency): number =>
  Number(a.archived) - Number(b.archived) ||
  (a.archived ? 0 : collator.compare(a.group ?? '', b.group ?? '')) ||
  collator.compare(a.name, b.name);

export function storedCurrencies(db: CurrencyDb): StoredCurrency[] {
  return db.select().from(currencies).all().map(toStored).sort(byListOrder);
}

export function listCurrencies(db: CurrencyDb, defaultId: string | null): Currency[] {
  const counts = new Map(
    db
      .select({ id: balances.currencyId, holders: sql<number>`count(*)` })
      .from(balances)
      .where(gt(balances.amount, 0))
      .groupBy(balances.currencyId)
      .all()
      .map((row) => [row.id, row.holders]),
  );
  return storedCurrencies(db).map((currency) => ({
    ...currency,
    isDefault: currency.id === defaultId,
    holders: counts.get(currency.id) ?? 0,
  }));
}

export function findCurrency(db: CurrencyDb, id: string): StoredCurrency | undefined {
  const row = db.select().from(currencies).where(eq(currencies.id, id)).get();
  return row === undefined ? undefined : toStored(row);
}

const takenBy = (db: CurrencyDb, name: string, except?: string): string | undefined =>
  db
    .select({ id: currencies.id, name: currencies.name })
    .from(currencies)
    .where(eq(currencies.nameKey, name.toLowerCase()))
    .all()
    .find((row) => row.id !== except)?.name;

export function createCurrency(
  db: CurrencyDb,
  input: CurrencyInput,
  now: number,
): { ok: true; id: string } | { ok: false; taken: string } {
  return db.transaction(() => {
    const taken = takenBy(db, input.name);
    if (taken !== undefined) return { ok: false, taken } as const;
    const id = randomUUID();
    db.insert(currencies)
      .values({ id, ...columns(input), archivedAt: null, createdAt: now })
      .run();
    return { ok: true, id } as const;
  });
}

export function updateCurrency(
  db: CurrencyDb,
  id: string,
  input: CurrencyInput,
): { ok: true } | { ok: false; taken: string } | { ok: false; missing: true } {
  return db.transaction(() => {
    if (findCurrency(db, id) === undefined) return { ok: false, missing: true } as const;
    const taken = takenBy(db, input.name, id);
    if (taken !== undefined) return { ok: false, taken } as const;
    db.update(currencies).set(columns(input)).where(eq(currencies.id, id)).run();
    return { ok: true } as const;
  });
}

/** False when there is no such currency. */
export function setArchived(db: CurrencyDb, id: string, archived: boolean, now: number): boolean {
  const changed = db
    .update(currencies)
    .set({ archivedAt: archived ? now : null })
    .where(eq(currencies.id, id))
    .run();
  return changed.changes > 0;
}

/** Removes the currency with its balances and history; false when there is none. */
export function deleteCurrency(db: CurrencyDb, id: string): boolean {
  return db.transaction(() => {
    const removed = db.delete(currencies).where(eq(currencies.id, id)).run();
    if (removed.changes === 0) return false;
    db.delete(balances).where(eq(balances.currencyId, id)).run();
    db.delete(history).where(eq(history.currencyId, id)).run();
    db.delete(unclaimed).where(eq(unclaimed.currencyId, id)).run();
    return true;
  });
}

export type Match =
  | { readonly kind: 'found'; readonly currency: StoredCurrency }
  | { readonly kind: 'archived'; readonly currency: StoredCurrency }
  | { readonly kind: 'none' };

/**
 * A currency as typed in chat: its name (ignoring case, archived ones too), else its singular or
 * plural label among the ones not archived (the first by name when two share a label).
 */
export function matchCurrency(db: CurrencyDb, word: string): Match {
  const key = word.trim().toLowerCase();
  const named = db.select().from(currencies).where(eq(currencies.nameKey, key)).get();
  if (named !== undefined) {
    const currency = toStored(named);
    return currency.archived ? { kind: 'archived', currency } : { kind: 'found', currency };
  }
  const labelled = storedCurrencies(db)
    .filter((currency) => !currency.archived)
    .sort((a, b) => collator.compare(a.name, b.name))
    .find(
      (currency) =>
        currency.singular.toLowerCase() === key || currency.plural.toLowerCase() === key,
    );
  return labelled === undefined ? { kind: 'none' } : { kind: 'found', currency: labelled };
}
