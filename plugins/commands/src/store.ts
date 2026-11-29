import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { PluginDb } from '@petalbot/sdk';
import * as schema from './db/schema.ts';
import { OwnCommand, Overrides } from './model.ts';

type Db = PluginDb<typeof schema>;

export interface StoredCommand {
  readonly command: OwnCommand;
  readonly createdAt: number;
}

/**
 * Own commands and plugin command overrides, kept in memory and written through to the DB.
 * Rows that no longer parse are skipped.
 */
export class CommandStore {
  readonly #db: Db;
  readonly #commands = new Map<string, StoredCommand>();
  readonly #overrides = new Map<string, Overrides>();
  #lastCreated = 0;

  constructor(db: Db) {
    this.#db = db;
    for (const row of db.select().from(schema.commands).all()) {
      const parsed = OwnCommand.safeParse(row.data);
      if (parsed.success) {
        this.#commands.set(row.id, { command: parsed.data, createdAt: row.createdAt });
        this.#lastCreated = Math.max(this.#lastCreated, row.createdAt);
      }
    }
    for (const row of db.select().from(schema.overrides).all()) {
      const parsed = Overrides.safeParse(row.data);
      if (parsed.success) this.#overrides.set(row.key, parsed.data);
    }
  }

  /** Oldest first: earlier commands keep a name when two claim it. */
  list(): StoredCommand[] {
    return [...this.#commands.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): OwnCommand | undefined {
    return this.#commands.get(id)?.command;
  }

  get size(): number {
    return this.#commands.size;
  }

  add(command: Omit<OwnCommand, 'id'>): OwnCommand {
    const stored = { ...command, id: randomUUID() };
    const createdAt = Math.max(Date.now(), this.#lastCreated + 1);
    this.#lastCreated = createdAt;
    this.#db.insert(schema.commands).values({ id: stored.id, createdAt, data: stored }).run();
    this.#commands.set(stored.id, { command: stored, createdAt });
    return stored;
  }

  /** Replaces an existing command; false when it doesn't exist. */
  update(command: OwnCommand): boolean {
    const current = this.#commands.get(command.id);
    if (current === undefined) return false;
    this.#db
      .update(schema.commands)
      .set({ data: command })
      .where(eq(schema.commands.id, command.id))
      .run();
    this.#commands.set(command.id, { command, createdAt: current.createdAt });
    return true;
  }

  remove(id: string): boolean {
    if (!this.#commands.delete(id)) return false;
    this.#db.delete(schema.commands).where(eq(schema.commands.id, id)).run();
    return true;
  }

  overrides(key: string): Overrides | undefined {
    return this.#overrides.get(key);
  }

  allOverrides(): ReadonlyMap<string, Overrides> {
    return this.#overrides;
  }

  saveOverrides(key: string, overrides: Overrides): void {
    this.#db
      .insert(schema.overrides)
      .values({ key, data: overrides })
      .onConflictDoUpdate({ target: schema.overrides.key, set: { data: overrides } })
      .run();
    this.#overrides.set(key, overrides);
  }

  /** Forgets a plugin command's changes and last info; false when there were none. */
  removeOverrides(key: string): boolean {
    if (!this.#overrides.delete(key)) return false;
    this.#db.delete(schema.overrides).where(eq(schema.overrides.key, key)).run();
    return true;
  }
}
