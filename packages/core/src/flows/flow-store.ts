import { Flow, upgradeFlow } from '@petalbot/flows';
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
  readonly updatedAt: number;
}

interface FlowRow {
  readonly definition: string;
  readonly enabled: number;
  readonly attention: string | null;
  readonly updated_at: number;
}

const COLUMNS = 'definition, enabled, attention, updated_at';

/** Flows and subflows, stored by the core (`petalbot_flows`). */
export class FlowStore {
  readonly #now: () => number;
  readonly #list;
  readonly #get;
  readonly #upsert;
  readonly #enable;
  readonly #delete;
  readonly #listeners = new Set<() => void>();

  constructor(sqlite: Sqlite, clock: { readonly now?: () => number } = {}) {
    sqlite.exec(SCHEMA);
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
    this.#delete = sqlite.prepare<[string]>('DELETE FROM petalbot_flows WHERE id = ?');
  }

  list(): StoredFlow[] {
    return this.#list.all().map(toStored);
  }

  get(id: string): StoredFlow | undefined {
    const row = this.#get.get(id);
    return row === undefined ? undefined : toStored(row);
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

  delete(id: string): void {
    this.#delete.run(id);
    this.#notify();
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }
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
      const stored: unknown = JSON.parse(row.definition);
      const upgraded = upgradeFlow(stored);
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
    updatedAt: row.updated_at,
  };
}
