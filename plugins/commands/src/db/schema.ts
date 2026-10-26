/**
 * The commands tables. Run `pnpm db:generate --name <change>` in this folder after a change.
 */
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Commands the user made: the `OwnCommand` as JSON. */
export const commands = sqliteTable('commands_commands', {
  id: text('id').primaryKey(),
  /** Earlier commands keep a name when two claim it. */
  createdAt: integer('created_at').notNull(),
  data: text('data', { mode: 'json' }).notNull(),
});

/** The user's changes to plugin commands, per provider key: `Overrides` as JSON. */
export const overrides = sqliteTable('commands_overrides', {
  key: text('key').primaryKey(),
  data: text('data', { mode: 'json' }).notNull(),
});

/** Uses per show, for caps: per viewer (`platform:id`) and in total (`*`). */
export const uses = sqliteTable(
  'commands_uses',
  {
    entry: text('entry').notNull(),
    show: text('show').notNull(),
    /** A connection, or `all` when the command counts every chat together. */
    scope: text('scope').notNull(),
    viewer: text('viewer').notNull(),
    count: integer('count').notNull(),
  },
  (table) => [primaryKey({ columns: [table.entry, table.show, table.scope, table.viewer] })],
);
