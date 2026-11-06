/**
 * The currency tables, defined with Drizzle.
 *
 * Runs in Node only: the server imports it, the contract and UI code never do. After changing
 * this file, run `pnpm db:generate --name <change>` in this folder. Never edit applied
 * migrations; add a new one.
 */
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const currencies = sqliteTable('currency_currencies', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** The name lowercased: names are unique ignoring case. */
  nameKey: text('name_key').notNull().unique(),
  singular: text('singular').notNull(),
  plural: text('plural').notNull(),
  group: text('group'),
  gifts: integer('gifts', { mode: 'boolean' }).notNull(),
  modsAdjust: integer('mods_adjust', { mode: 'boolean' }).notNull(),
  /** The `Earning` settings as JSON, parsed on read. */
  earning: text('earning', { mode: 'json' }).notNull(),
  archivedAt: integer('archived_at'),
  createdAt: integer('created_at').notNull(),
});

export const balances = sqliteTable(
  'currency_balances',
  {
    currencyId: text('currency_id').notNull(),
    platform: text('platform').notNull(),
    userId: text('user_id').notNull(),
    login: text('login').notNull(),
    displayName: text('display_name').notNull(),
    /** The connection the viewer was last seen on. */
    connection: text('connection').notNull(),
    amount: integer('amount').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.currencyId, table.platform, table.userId] }),
    index('currency_balances_top').on(table.currencyId, table.amount),
    index('currency_balances_viewer').on(table.platform, table.userId),
  ],
);

export const history = sqliteTable(
  'currency_history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    currencyId: text('currency_id').notNull(),
    platform: text('platform').notNull(),
    userId: text('user_id').notNull(),
    delta: integer('delta').notNull(),
    after: integer('after').notNull(),
    kind: text('kind').notNull(),
    /** The `Actor` as JSON. */
    actor: text('actor', { mode: 'json' }).notNull(),
    reason: text('reason'),
    /** Watching entries: the show they roll up. */
    showId: text('show_id'),
    /** Survives the retention period (changes people made, imports). */
    kept: integer('kept', { mode: 'boolean' }).notNull(),
    at: integer('at').notNull(),
  },
  (table) => [
    index('currency_history_viewer').on(table.currencyId, table.platform, table.userId, table.id),
    index('currency_history_expiry').on(table.kept, table.at),
    uniqueIndex('currency_history_watching')
      .on(table.currencyId, table.platform, table.userId, table.showId)
      .where(sql`${table.kind} = 'watching'`),
  ],
);

/** Imported balances whose viewer wasn't found: claimed when that login first chats. */
export const unclaimed = sqliteTable(
  'currency_unclaimed',
  {
    currencyId: text('currency_id').notNull(),
    platform: text('platform').notNull(),
    /** Lowercased. */
    login: text('login').notNull(),
    displayName: text('display_name'),
    amount: integer('amount').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.currencyId, table.platform, table.login] }),
    index('currency_unclaimed_login').on(table.platform, table.login),
  ],
);
