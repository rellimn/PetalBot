import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from '../src/db/schema.ts';

/** A fresh in-memory database with the plugin's migrations. */
export const openDb = () => {
  const db = drizzle(new Database(':memory:'), { schema });
  migrate(db, { migrationsFolder: join(import.meta.dirname, '../drizzle') });
  return db;
};
