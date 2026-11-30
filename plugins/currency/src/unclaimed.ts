/**
 * Unclaimed balances: imported amounts whose viewer wasn't found by name. They move to the
 * viewer's balance when that login first chats (or when a mod assigns them). Synchronous, so
 * every check and write of one call is one transaction.
 */
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Actor, Viewer } from '@petalbot/sdk';
import type { CurrencyDb } from './currencies.ts';
import { balances, currencies, history, unclaimed } from './db/schema.ts';
import { balanceOf, matcher, type Applied, type Change, type TooLarge } from './ledger.ts';
import {
  MAX_AMOUNT,
  compareNames,
  type SortDirection,
  type UnclaimedRow,
  type UnclaimedSort,
} from './model.ts';

export interface NewUnclaimed {
  readonly platform: string;
  readonly login: string;
  readonly displayName?: string | null | undefined;
  readonly amount: number;
}

/** Adds rows; a login already waiting in the currency gets the amounts summed (up to the maximum). */
export function addUnclaimed(
  db: CurrencyDb,
  currency: string,
  rows: readonly NewUnclaimed[],
  now: number,
): void {
  db.transaction(() => {
    for (const row of rows) {
      db.insert(unclaimed)
        .values({
          currencyId: currency,
          platform: row.platform,
          login: row.login.toLowerCase(),
          displayName: row.displayName ?? null,
          amount: Math.min(row.amount, MAX_AMOUNT),
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: [unclaimed.currencyId, unclaimed.platform, unclaimed.login],
          set: { amount: sql`min(${unclaimed.amount} + ${row.amount}, ${MAX_AMOUNT})` },
        })
        .run();
    }
  });
}

/**
 * Highest first unless `sort` says otherwise (ties: highest, then login); `count` is the whole
 * currency's and `matches` the search's, `search` matches login or display name (ignoring case in
 * JavaScript, so "ä" finds "Ä"; SQLite only folds ASCII). The name order (the login, as shown)
 * also sorts in JavaScript.
 */
export function listUnclaimed(
  db: CurrencyDb,
  currency: string,
  search: string | undefined,
  limit: number,
  sort: UnclaimedSort = 'amount',
  dir: SortDirection = 'desc',
): { entries: UnclaimedRow[]; count: number; matches: number; more: boolean } {
  const matches = matcher(search);
  const direction = dir === 'asc' ? asc : desc;
  const query = db
    .select()
    .from(unclaimed)
    .where(eq(unclaimed.currencyId, currency))
    .orderBy(
      ...(sort === 'imported' ? [direction(unclaimed.createdAt), desc(unclaimed.amount)] : []),
      sort === 'amount' ? direction(unclaimed.amount) : desc(unclaimed.amount),
      unclaimed.login,
      unclaimed.platform,
    );
  let found =
    matches === undefined && sort !== 'name'
      ? query.limit(limit + 1).all()
      : query
          .all()
          .filter(
            (row) => matches === undefined || matches(row.login) || matches(row.displayName ?? ''),
          );
  if (sort === 'name') {
    const sign = dir === 'asc' ? 1 : -1;
    found = found.sort((a, b) => sign * compareNames(a.login, b.login));
  }
  const rows = found.slice(0, limit + 1);
  const count =
    db
      .select({ count: sql<number>`count(*)` })
      .from(unclaimed)
      .where(eq(unclaimed.currencyId, currency))
      .get()?.count ?? 0;
  return {
    entries: rows.slice(0, limit).map((row) => ({
      platform: row.platform,
      login: row.login,
      displayName: row.displayName,
      amount: row.amount,
      since: row.createdAt,
    })),
    count,
    matches: matches === undefined ? count : found.length,
    more: rows.length > limit,
  };
}

const rowKey = (currency: string, platform: string, login: string) =>
  and(
    eq(unclaimed.currencyId, currency),
    eq(unclaimed.platform, platform),
    eq(unclaimed.login, login.toLowerCase()),
  );

/** Moves one unclaimed amount onto `viewer` (inside a caller's transaction). */
function move(
  db: CurrencyDb,
  row: typeof unclaimed.$inferSelect,
  viewer: Viewer,
  actor: Actor,
  now: number,
  reason: string | null = null,
): Change | undefined {
  const before = balanceOf(db, row.currencyId, viewer.platform, viewer.id);
  if (before + row.amount > MAX_AMOUNT) return undefined;
  const after = before + row.amount;
  const names = {
    login: viewer.login,
    displayName: viewer.displayName,
    connection: viewer.connection,
  };
  db.insert(balances)
    .values({
      currencyId: row.currencyId,
      platform: viewer.platform,
      userId: viewer.id,
      ...names,
      amount: after,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [balances.currencyId, balances.platform, balances.userId],
      set: { ...names, amount: after, updatedAt: now },
    })
    .run();
  db.insert(history)
    .values({
      currencyId: row.currencyId,
      platform: viewer.platform,
      userId: viewer.id,
      delta: row.amount,
      after,
      kind: 'claim',
      actor,
      reason,
      showId: null,
      kept: true,
      at: now,
    })
    .run();
  db.delete(unclaimed)
    .where(rowKey(row.currencyId, row.platform, row.login))
    .run();
  return {
    currency: row.currencyId,
    user: viewer,
    before,
    after,
    delta: row.amount,
    kind: 'claim',
    actor,
  };
}

/**
 * A viewer chatted: every unclaimed amount of their login in a non-archived currency moves to
 * them. `full` names the currencies where it stayed because the balance would pass the maximum.
 */
export function claimFor(
  db: CurrencyDb,
  viewer: Viewer,
  actor: Actor,
  now: number,
): { changes: Change[]; full: string[] } {
  return db.transaction(() => {
    const rows = db
      .select({ row: unclaimed })
      .from(unclaimed)
      .innerJoin(currencies, eq(currencies.id, unclaimed.currencyId))
      .where(
        and(
          eq(unclaimed.platform, viewer.platform),
          eq(unclaimed.login, viewer.login.toLowerCase()),
          isNull(currencies.archivedAt),
        ),
      )
      .all();
    const changes: Change[] = [];
    const full: string[] = [];
    for (const { row } of rows) {
      const change = move(db, row, viewer, actor, now);
      if (change === undefined) full.push(row.currencyId);
      else changes.push(change);
    }
    return { changes, full };
  });
}

/** A mod gives an unclaimed amount to a viewer they chose. */
export function assignUnclaimed(
  db: CurrencyDb,
  input: {
    readonly currency: string;
    readonly platform: string;
    readonly login: string;
    readonly viewer: Viewer;
    readonly actor: Actor;
  },
  now: number,
):
  | Applied
  | TooLarge
  | { readonly ok: false; readonly error: 'not-found' }
  | { readonly ok: false; readonly error: 'platform' } {
  return db.transaction(() => {
    const row = db
      .select()
      .from(unclaimed)
      .where(rowKey(input.currency, input.platform, input.login))
      .get();
    if (row === undefined) return { ok: false, error: 'not-found' } as const;
    // The login belongs to that platform: a viewer elsewhere is somebody else.
    if (input.viewer.platform !== row.platform) return { ok: false, error: 'platform' } as const;
    // The history keeps the login it was imported under.
    const change = move(db, row, input.viewer, input.actor, now, `Assigned from ${row.login}`);
    if (change === undefined) return { ok: false, error: 'too-large' } as const;
    return { ok: true, balance: change.after, changes: [change] } as const;
  });
}

/** Deletes one unclaimed amount; false when there is none. */
export function removeUnclaimed(
  db: CurrencyDb,
  currency: string,
  platform: string,
  login: string,
): boolean {
  return (
    db
      .delete(unclaimed)
      .where(rowKey(currency, platform, login))
      .run().changes > 0
  );
}
