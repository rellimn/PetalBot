import { Flow, upgradeFlow } from '@petalbot/flows';
import type { Logger } from '@petalbot/sdk';
import type { Sqlite } from '../storage/database.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS petalbot_flows (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  attention TEXT,
  definition TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

export interface StoredFlow {
  readonly flow: Flow;
  readonly enabled: boolean;
  /** Why the core switched the flow off ("Needs attention"), until it is switched on again. */
  readonly attention: string | null;
  /** The owner lets mods run it from widgets. Kept outside the definition (not exported). */
  readonly modsMayUse: boolean;
  readonly updatedAt: number;
}

interface FlowRow {
  readonly id: string;
  readonly definition: string;
  readonly enabled: number;
  readonly attention: string | null;
  readonly mods_may_use: number;
  readonly updated_at: number;
}

const COLUMNS = 'id, definition, enabled, attention, mods_may_use, updated_at';

/** Flows and subflows, stored by the core (`petalbot_flows`). */
export class FlowStore {
  readonly #now: () => number;
  readonly #list;
  readonly #get;
  readonly #upsert;
  readonly #enable;
  readonly #mods;
  readonly #delete;
  readonly #listeners = new Set<() => void>();
  readonly #log: Logger | undefined;
  /** Rows already reported as unreadable, so the log names each one once. */
  readonly #reported = new Set<string>();

  constructor(sqlite: Sqlite, clock: { readonly now?: () => number } = {}, log?: Logger) {
    this.#log = log;
    sqlite.exec(SCHEMA);
    addColumn(sqlite, 'petalbot_flows', 'mods_may_use', 'INTEGER NOT NULL DEFAULT 0');
    migrate(sqlite);
    this.#now = clock.now ?? Date.now;
    this.#list = sqlite.prepare<[], FlowRow>(`SELECT ${COLUMNS} FROM petalbot_flows ORDER BY id`);
    this.#get = sqlite.prepare<[string], FlowRow>(
      `SELECT ${COLUMNS} FROM petalbot_flows WHERE id = ?`,
    );
    this.#upsert = sqlite.prepare<[string, string, string, string, number]>(
      'INSERT INTO petalbot_flows (id, kind, name, enabled, attention, definition, updated_at) ' +
        'VALUES (?, ?, ?, 0, NULL, ?, ?) ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, ' +
        'name = excluded.name, definition = excluded.definition, updated_at = excluded.updated_at',
    );
    this.#enable = sqlite.prepare<[number, string | null, string]>(
      'UPDATE petalbot_flows SET enabled = ?, attention = ? WHERE id = ?',
    );
    this.#mods = sqlite.prepare<[number, string]>(
      'UPDATE petalbot_flows SET mods_may_use = ? WHERE id = ?',
    );
    this.#delete = sqlite.prepare<[string]>('DELETE FROM petalbot_flows WHERE id = ?');
  }

  /** Every readable flow; a row that no longer parses is skipped (and logged once). */
  list(): StoredFlow[] {
    return this.#list.all().flatMap((row) => this.#read(row) ?? []);
  }

  get(id: string): StoredFlow | undefined {
    const row = this.#get.get(id);
    return row === undefined ? undefined : this.#read(row);
  }

  /** Inserts (switched off) or replaces the definition; keeps `enabled` and `attention`. */
  save(flow: Flow): StoredFlow {
    this.#upsert.run(flow.id, flow.kind, flow.name, JSON.stringify(flow), this.#now());
    this.#notify();
    const saved = this.get(flow.id);
    if (saved === undefined) throw new Error(`Flow "${flow.id}" was not saved`);
    return saved;
  }

  setEnabled(id: string, enabled: boolean, attention: string | null): void {
    this.#enable.run(enabled ? 1 : 0, attention, id);
    this.#notify();
  }

  setModsMayUse(id: string, modsMayUse: boolean): void {
    this.#mods.run(modsMayUse ? 1 : 0, id);
    this.#notify();
  }

  delete(id: string): void {
    this.#delete.run(id);
    this.#notify();
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #read(row: FlowRow): StoredFlow | undefined {
    try {
      return toStored(row);
    } catch (error) {
      if (!this.#reported.has(row.id)) {
        this.#reported.add(row.id);
        this.#log?.error('A stored flow could not be read; it is skipped', {
          id: row.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return undefined;
    }
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

/** Adds a column that tables created by an older version lack. */
export function addColumn(sqlite: Sqlite, table: string, column: string, definition: string): void {
  const columns = sqlite.prepare<[], { name: string }>(`PRAGMA table_info(${table})`).all();
  if (columns.some((info) => info.name === column)) return;
  sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/** Rewrites rows stored with an older schema version in the current one; idempotent. */
function migrate(sqlite: Sqlite): void {
  const rows = sqlite
    .prepare<[], { id: string; definition: string }>('SELECT id, definition FROM petalbot_flows')
    .all();
  const update = sqlite.prepare<[string, string]>(
    'UPDATE petalbot_flows SET definition = ? WHERE id = ?',
  );
  sqlite.transaction(() => {
    for (const row of rows) {
      let stored: unknown;
      let upgraded: unknown;
      try {
        stored = JSON.parse(row.definition);
        upgraded = upgradeFlow(stored);
      } catch {
        // Unreadable: left as it is; reading it skips and logs it.
        continue;
      }
      if (upgraded !== stored) update.run(JSON.stringify(upgraded), row.id);
    }
  })();
}

function toStored(row: FlowRow): StoredFlow {
  return {
    // Parsed again: defaults of newer schema fields apply to rows stored before them.
    flow: Flow.parse(upgradeFlow(JSON.parse(row.definition))),
    enabled: row.enabled === 1,
    attention: row.attention,
    modsMayUse: row.mods_may_use === 1,
    updatedAt: row.updated_at,
  };
}
