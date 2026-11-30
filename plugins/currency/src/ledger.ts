/**
 * Balances and their history: synchronous, so every operation reads, checks and writes in one
 * transaction with nothing running in between (two spends can't both pass the check). Each
 * operation answers the changes to announce; the server emits them after it returns.
 */
import { and, asc, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { Actor, type Viewer } from '@petalbot/sdk';
import type { CurrencyDb } from './currencies.ts';
import { balances, currencies, history } from './db/schema.ts';
import {
  MAX_AMOUNT,
  compareNames,
  type BalanceRow,
  type BalanceSort,
  type SortDirection,
  type HistoryEntry,
  type HistoryKind,
  type TopEntry,
} from './model.ts';

/** One balance that changed, as `currency.balanceChanged` announces it. */
export interface Change {
  readonly currency: string;
  readonly user: Viewer;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
  readonly kind: HistoryKind;
  readonly actor: Actor;
}

export interface Op {
  readonly currency: string;
  readonly actor: Actor;
  readonly reason?: string | undefined;
  /** The entry survives the retention period (a change a person made, an import). */
  readonly keep?: boolean | undefined;
}

export interface TooLarge {
  readonly ok: false;
  readonly error: 'too-large';
}
export interface NotEnough {
  readonly ok: false;
  readonly error: 'not-enough';
  readonly balance: number;
}
export interface SameViewer {
  readonly ok: false;
  readonly error: 'same-viewer';
}

export interface Changed {
  readonly ok: false;
  readonly error: 'changed';
  readonly balance: number;
}

export interface Applied {
  readonly ok: true;
  readonly balance: number;
  readonly changes: Change[];
}

const where = (currency: string, platform: string, userId: string) =>
  and(
    eq(balances.currencyId, currency),
    eq(balances.platform, platform),
    eq(balances.userId, userId),
  );

export function balanceOf(db: CurrencyDb, currency: string, platform: string, userId: string) {
  return (
    db
      .select({ amount: balances.amount })
      .from(balances)
      .where(where(currency, platform, userId))
      .get()?.amount ?? 0
  );
}

function upsertBalance(
  db: CurrencyDb,
  currency: string,
  viewer: Viewer,
  amount: number,
  now: number,
): void {
  const names = {
    login: viewer.login,
    displayName: viewer.displayName,
    connection: viewer.connection,
  };
  db.insert(balances)
    .values({
      currencyId: currency,
      platform: viewer.platform,
      userId: viewer.id,
      ...names,
      amount,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [balances.currencyId, balances.platform, balances.userId],
      set: { ...names, amount, updatedAt: now },
    })
    .run();
}

/** Stores `after` for the viewer with one history entry; nothing when it doesn't change. */
export function writeChange(
  db: CurrencyDb,
  op: Op,
  viewer: Viewer,
  before: number,
  after: number,
  kind: HistoryKind,
  now: number,
): Change[] {
  if (after === before) return [];
  upsertBalance(db, op.currency, viewer, after, now);
  db.insert(history)
    .values({
      currencyId: op.currency,
      platform: viewer.platform,
      userId: viewer.id,
      delta: after - before,
      after,
      kind,
      actor: op.actor,
      reason: op.reason ?? null,
      showId: null,
      kept: op.keep === true,
      at: now,
    })
    .run();
  return [
    {
      currency: op.currency,
      user: viewer,
      before,
      after,
      delta: after - before,
      kind,
      actor: op.actor,
    },
  ];
}

export function add(
  db: CurrencyDb,
  op: Op & { readonly viewer: Viewer; readonly amount: number },
  now: number,
): Applied | TooLarge {
  return db.transaction(() => {
    const before = balanceOf(db, op.currency, op.viewer.platform, op.viewer.id);
    if (before + op.amount > MAX_AMOUNT) return { ok: false, error: 'too-large' } as const;
    const after = before + op.amount;
    return {
      ok: true,
      balance: after,
      changes: writeChange(db, op, op.viewer, before, after, 'add', now),
    };
  });
}

export function spend(
  db: CurrencyDb,
  op: Op & { readonly viewer: Viewer; readonly amount: number },
  now: number,
): Applied | NotEnough {
  return db.transaction(() => {
    const before = balanceOf(db, op.currency, op.viewer.platform, op.viewer.id);
    if (before < op.amount) return { ok: false, error: 'not-enough', balance: before } as const;
    const after = before - op.amount;
    return {
      ok: true,
      balance: after,
      changes: writeChange(db, op, op.viewer, before, after, 'spend', now),
    };
  });
}

/** Spends what there is, at most `amount` (a mod's "remove"): never below 0, never refused. */
export function remove(
  db: CurrencyDb,
  op: Op & { readonly viewer: Viewer; readonly amount: number },
  now: number,
): Applied {
  return db.transaction(() => {
    const before = balanceOf(db, op.currency, op.viewer.platform, op.viewer.id);
    const after = Math.max(0, before - op.amount);
    return {
      ok: true,
      balance: after,
      changes: writeChange(db, op, op.viewer, before, after, 'spend', now),
    };
  });
}

type SetOp = Op & { readonly viewer: Viewer; readonly amount: number };

/** Sets a balance; with `expected`, only while the balance still is that. */
export function setBalance(db: CurrencyDb, op: SetOp, now: number): Applied;
export function setBalance(
  db: CurrencyDb,
  op: SetOp & { readonly expected: number | undefined },
  now: number,
): Applied | Changed;
export function setBalance(
  db: CurrencyDb,
  op: SetOp & { readonly expected?: number | undefined },
  now: number,
): Applied | Changed {
  return db.transaction(() => {
    const before = balanceOf(db, op.currency, op.viewer.platform, op.viewer.id);
    if (op.expected !== undefined && op.expected !== before) {
      return { ok: false, error: 'changed', balance: before } as const;
    }
    return {
      ok: true,
      balance: op.amount,
      changes: writeChange(db, op, op.viewer, before, op.amount, 'set', now),
    };
  });
}

export function transfer(
  db: CurrencyDb,
  op: Op & { readonly from: Viewer; readonly to: Viewer; readonly amount: number },
  now: number,
):
  | { readonly ok: true; readonly from: number; readonly to: number; readonly changes: Change[] }
  | TooLarge
  | NotEnough
  | SameViewer {
  return db.transaction(() => {
    const { from, to } = op;
    if (from.platform === to.platform && from.id === to.id) {
      return { ok: false, error: 'same-viewer' } as const;
    }
    const fromBefore = balanceOf(db, op.currency, from.platform, from.id);
    if (fromBefore < op.amount)
      return { ok: false, error: 'not-enough', balance: fromBefore } as const;
    const toBefore = balanceOf(db, op.currency, to.platform, to.id);
    if (toBefore + op.amount > MAX_AMOUNT) return { ok: false, error: 'too-large' } as const;
    const changes = [
      ...writeChange(db, op, from, fromBefore, fromBefore - op.amount, 'transfer-out', now),
      ...writeChange(db, op, to, toBefore, toBefore + op.amount, 'transfer-in', now),
    ];
    return { ok: true, from: fromBefore - op.amount, to: toBefore + op.amount, changes } as const;
  });
}

/** One viewer's pay for a watching tick. */
export interface Payment {
  readonly viewer: Viewer;
  readonly amount: number;
}

/**
 * Pays a watching tick in one transaction. Each viewer's watching entry for the show grows
 * instead of adding one per tick; viewers who would pass the maximum are skipped.
 */
export function payWatching(
  db: CurrencyDb,
  input: {
    readonly currency: string;
    readonly showId: string;
    readonly actor: Actor;
    readonly payments: readonly Payment[];
  },
  now: number,
): { changes: Change[]; skipped: Viewer[] } {
  return db.transaction(() => {
    const changes: Change[] = [];
    const skipped: Viewer[] = [];
    // Archived or deleted while the tick waited for the viewer list: pay nothing.
    const target = db
      .select({ archivedAt: currencies.archivedAt })
      .from(currencies)
      .where(eq(currencies.id, input.currency))
      .get();
    if (target?.archivedAt !== null) return { changes, skipped };
    for (const { viewer, amount } of input.payments) {
      const before = balanceOf(db, input.currency, viewer.platform, viewer.id);
      if (before + amount > MAX_AMOUNT) {
        skipped.push(viewer);
        continue;
      }
      const after = before + amount;
      upsertBalance(db, input.currency, viewer, after, now);
      const entry = and(
        eq(history.currencyId, input.currency),
        eq(history.platform, viewer.platform),
        eq(history.userId, viewer.id),
        eq(history.showId, input.showId),
        eq(history.kind, 'watching'),
      );
      const rolled = db
        .update(history)
        .set({ delta: sql`${history.delta} + ${amount}`, after, at: now })
        .where(entry)
        .run();
      if (rolled.changes === 0) {
        db.insert(history)
          .values({
            currencyId: input.currency,
            platform: viewer.platform,
            userId: viewer.id,
            delta: amount,
            after,
            kind: 'watching',
            actor: input.actor,
            reason: null,
            showId: input.showId,
            kept: false,
            at: now,
          })
          .run();
      }
      changes.push({
        currency: input.currency,
        user: viewer,
        before,
        after,
        delta: amount,
        kind: 'watching',
        actor: input.actor,
      });
    }
    return { changes, skipped };
  });
}

type StoredBalance = typeof balances.$inferSelect;

const viewerOf = (row: StoredBalance): Viewer => ({
  id: row.userId,
  login: row.login,
  displayName: row.displayName,
  platform: row.platform,
  connection: row.connection,
});

/** Highest first; on a tie, who got there first. Balances of 0 aren't listed. */
export function topOf(db: CurrencyDb, currency: string, limit: number): TopEntry[] {
  return db
    .select()
    .from(balances)
    .where(and(eq(balances.currencyId, currency), gt(balances.amount, 0)))
    .orderBy(desc(balances.amount), asc(balances.updatedAt))
    .limit(limit)
    .all()
    .map((row, index) => ({ rank: index + 1, user: viewerOf(row), amount: row.amount }));
}

/** Newest first; `before` is an entry id (the last one of the previous page). */
export function historyOf(
  db: CurrencyDb,
  currency: string,
  platform: string,
  userId: string,
  before: number | undefined,
  limit: number,
): { entries: HistoryEntry[]; more: boolean } {
  const rows = db
    .select()
    .from(history)
    .where(
      and(
        eq(history.currencyId, currency),
        eq(history.platform, platform),
        eq(history.userId, userId),
        before === undefined ? undefined : lt(history.id, before),
      ),
    )
    .orderBy(desc(history.id))
    .limit(limit + 1)
    .all();
  return {
    entries: rows.slice(0, limit).map((row) => ({
      id: row.id,
      delta: row.delta,
      after: row.after,
      kind: row.kind as HistoryKind,
      actor: Actor.parse(row.actor),
      reason: row.reason,
      at: row.at,
    })),
    more: rows.length > limit,
  };
}

/** Removes expiring entries older than `olderThan`; answers how many. */
export function prune(db: CurrencyDb, olderThan: number): number {
  return db
    .delete(history)
    .where(and(eq(history.kept, false), lt(history.at, olderThan)))
    .run().changes;
}

/** A viewer seen with new names (renamed on the platform) or on another connection. */
export function touchViewer(db: CurrencyDb, viewer: Viewer): void {
  db.update(balances)
    .set({ login: viewer.login, displayName: viewer.displayName, connection: viewer.connection })
    .where(
      and(
        eq(balances.platform, viewer.platform),
        eq(balances.userId, viewer.id),
        sql`(${balances.login} <> ${viewer.login} OR ${balances.displayName} <> ${viewer.displayName} OR ${balances.connection} <> ${viewer.connection})`,
      ),
    )
    .run();
}

/**
 * A search as a test on names, ignoring case the JavaScript way (SQLite's `lower()` and LIKE only
 * fold ASCII, so "ä" wouldn't find "Ä"); undefined for no search.
 */
export function matcher(search: string | undefined): ((name: string) => boolean) | undefined {
  const text = search?.trim().toLowerCase() ?? '';
  if (text === '') return undefined;
  return (name) => name.toLowerCase().includes(text);
}

interface RankedRow {
  user_id: string;
  platform: string;
  login: string;
  display_name: string;
  connection: string;
  amount: number;
  updated_at: number;
  rank: number;
}

/**
 * The Balances page: balances above 0, each with its rank in the whole currency (by amount, ties:
 * who got there first), also while `search` filters by login or display name or `sort` orders by
 * another column. Ties in the sort fall back to the rank, so a longer page continues the shorter
 * one. `holders` and `total` count the whole currency.
 */
export function balancesOf(
  db: CurrencyDb,
  currency: string,
  search: string | undefined,
  limit: number,
  sort: BalanceSort = 'amount',
  dir: SortDirection = 'desc',
): { entries: BalanceRow[]; holders: number; total: number; more: boolean } {
  const ranked = sql`(SELECT *, ROW_NUMBER() OVER (ORDER BY ${balances.amount} DESC, ${balances.updatedAt} ASC) AS rank
    FROM ${balances} WHERE ${balances.currencyId} = ${currency} AND ${balances.amount} > 0)`;
  const direction = sql.raw(dir === 'asc' ? 'ASC' : 'DESC');
  // Highest amount first is the rank order; the name order starts from it (ties by rank).
  const order =
    sort === 'updated'
      ? sql`updated_at ${direction}, rank`
      : sort === 'amount' && dir === 'asc'
        ? sql`rank DESC`
        : sql`rank`;
  const matches = matcher(search);
  // A search and the name order work in JavaScript, which folds case beyond ASCII (see `matcher`).
  const inJs = matches !== undefined || sort === 'name';
  let rows = db.all<RankedRow>(
    inJs
      ? sql`SELECT * FROM ${ranked} ORDER BY ${order}`
      : sql`SELECT * FROM ${ranked} ORDER BY ${order} LIMIT ${limit + 1}`,
  );
  if (matches !== undefined) {
    rows = rows.filter((row) => matches(row.login) || matches(row.display_name));
  }
  if (sort === 'name') {
    const sign = dir === 'asc' ? 1 : -1;
    // Stable: equal names keep the rank order.
    rows = rows.sort((a, b) => sign * compareNames(a.display_name, b.display_name));
  }
  rows = rows.slice(0, limit + 1);
  const totals = db
    .select({
      holders: sql<number>`count(*)`,
      total: sql<number>`coalesce(sum(${balances.amount}), 0)`,
    })
    .from(balances)
    .where(and(eq(balances.currencyId, currency), gt(balances.amount, 0)))
    .get();
  return {
    entries: rows.slice(0, limit).map((row) => ({
      rank: row.rank,
      user: {
        id: row.user_id,
        login: row.login,
        displayName: row.display_name,
        platform: row.platform,
        connection: row.connection,
      },
      amount: row.amount,
      updatedAt: row.updated_at,
    })),
    holders: totals?.holders ?? 0,
    total: totals?.total ?? 0,
    more: rows.length > limit,
  };
}

/** The non-archived currencies a viewer holds more than 0 of, by name. */
export function viewerCurrencies(
  db: CurrencyDb,
  platform: string,
  userId: string,
): { currency: string; name: string; amount: number }[] {
  return db
    .select({ currency: currencies.id, name: currencies.name, amount: balances.amount })
    .from(balances)
    .innerJoin(currencies, eq(currencies.id, balances.currencyId))
    .where(
      and(
        eq(balances.platform, platform),
        eq(balances.userId, userId),
        gt(balances.amount, 0),
        isNull(currencies.archivedAt),
      ),
    )
    .all()
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}
