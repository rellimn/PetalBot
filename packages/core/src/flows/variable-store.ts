import { Variable } from '@petalbot/flows';
import type { Logger, Viewer } from '@petalbot/sdk';
import type { Sqlite } from '../storage/database.ts';
import { addColumn } from './flow-store.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS petalbot_flow_variables (
  id TEXT PRIMARY KEY,
  definition TEXT NOT NULL,
  value TEXT
);
CREATE TABLE IF NOT EXISTS petalbot_flow_variable_values (
  variable_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (variable_id, platform, user_id)
);
`;

export type VariableValue = number | string | boolean;

export interface VariableChange {
  readonly variableId: string;
  /** Set for per-viewer variables. */
  readonly viewer?: Viewer;
  readonly value: VariableValue;
  readonly previous: VariableValue;
}

export interface ViewerValue {
  readonly platform: string;
  readonly userId: string;
  readonly displayName: string;
  readonly value: VariableValue;
}

/** Where a value lives: a viewer's row, or the variable's own (global) value. */
export interface ViewerKey {
  readonly platform: string;
  readonly id: string;
  readonly displayName?: string;
}

/** Flow variables and their values (`petalbot_flow_variables`, `..._values`). */
export class VariableStore {
  readonly #sqlite: Sqlite;
  readonly #listeners = new Set<(change: VariableChange) => void>();
  readonly #log: Logger | undefined;
  /** Rows already reported as unreadable, so the log names each one once. */
  readonly #reported = new Set<string>();

  constructor(sqlite: Sqlite, log?: Logger) {
    sqlite.exec(SCHEMA);
    addColumn(sqlite, 'petalbot_flow_variables', 'mods_may_use', 'INTEGER NOT NULL DEFAULT 1');
    this.#sqlite = sqlite;
    this.#log = log;
  }

  /** Every readable variable; a row that no longer parses is skipped (and logged once). */
  list(): Variable[] {
    return this.#sqlite
      .prepare<[], { id: string; definition: string }>(
        'SELECT id, definition FROM petalbot_flow_variables ORDER BY id',
      )
      .all()
      .flatMap((row) => this.#read(row) ?? []);
  }

  get(id: string): Variable | undefined {
    const row = this.#sqlite
      .prepare<[string], { id: string; definition: string }>(
        'SELECT id, definition FROM petalbot_flow_variables WHERE id = ?',
      )
      .get(id);
    return row === undefined ? undefined : this.#read(row);
  }

  #read(row: { readonly id: string; readonly definition: string }): Variable | undefined {
    try {
      return Variable.parse(JSON.parse(row.definition));
    } catch (error) {
      if (!this.#reported.has(row.id)) {
        this.#reported.add(row.id);
        this.#log?.error('A stored variable could not be read; it is skipped', {
          id: row.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return undefined;
    }
  }

  /** Creates or replaces a definition; a changed type or scope drops the stored values. */
  save(variable: Variable): void {
    const previous = this.get(variable.id);
    this.#sqlite.transaction(() => {
      if (
        previous !== undefined &&
        (previous.type !== variable.type || previous.scope !== variable.scope)
      ) {
        this.#dropValues(variable.id);
      }
      this.#sqlite
        .prepare<[string, string]>(
          'INSERT INTO petalbot_flow_variables (id, definition, value) VALUES (?, ?, NULL) ' +
            'ON CONFLICT (id) DO UPDATE SET definition = excluded.definition',
        )
        .run(variable.id, JSON.stringify(variable));
    })();
  }

  /** The owner lets mods change it from widgets. Kept outside the definition (not exported). */
  modsMayUse(id: string): boolean {
    const row = this.#sqlite
      .prepare<[string], { mods_may_use: number }>(
        'SELECT mods_may_use FROM petalbot_flow_variables WHERE id = ?',
      )
      .get(id);
    return row?.mods_may_use === 1;
  }

  setModsMayUse(id: string, modsMayUse: boolean): void {
    this.#sqlite
      .prepare<[number, string]>('UPDATE petalbot_flow_variables SET mods_may_use = ? WHERE id = ?')
      .run(modsMayUse ? 1 : 0, id);
  }

  delete(id: string): void {
    this.#sqlite.transaction(() => {
      this.#dropValues(id);
      this.#sqlite.prepare<[string]>('DELETE FROM petalbot_flow_variables WHERE id = ?').run(id);
    })();
  }

  read(id: string, viewer?: ViewerKey): VariableValue {
    const variable = this.#require(id);
    const stored = viewer === undefined ? this.#global(id) : this.#viewerValue(id, viewer);
    return stored ?? variable.default;
  }

  write(id: string, value: VariableValue, viewer?: ViewerKey): VariableValue {
    return this.#change(id, viewer, () => value);
  }

  /** Adds to a number variable in one transaction; returns the new value. */
  add(id: string, amount: number, viewer?: ViewerKey): number {
    return this.#change(id, viewer, (previous) => Number(previous) + amount) as number;
  }

  reset(id: string, viewer?: ViewerKey): VariableValue {
    return this.#change(id, viewer, () => this.#require(id).default);
  }

  /** Resets the global value and every viewer's value, without telling listeners. */
  resetAll(id: string): void {
    this.#sqlite.transaction(() => {
      this.#dropValues(id);
    })();
  }

  /**
   * A per-viewer variable's values, 50 per page by default. `sort`: `viewer` (the display name,
   * case-insensitive; default) or `value` in the variable's type (numbers numerically, text
   * ignoring ASCII case, no before yes). `dir` defaults to the column's first direction: numbers
   * highest first, the rest A-Z. Ties fall back to the viewer, so pages continue each other.
   */
  values(
    id: string,
    query: {
      readonly search?: string;
      readonly limit?: number;
      readonly offset?: number;
      readonly sort?: 'viewer' | 'value';
      readonly dir?: 'asc' | 'desc';
    },
  ): ViewerValue[] {
    const search = `%${(query.search ?? '').toLowerCase()}%`;
    const sort = query.sort ?? 'viewer';
    const type = this.get(id)?.type;
    const first = sort === 'value' && type === 'number' ? 'desc' : 'asc';
    // Only these two words reach the SQL text.
    const dir = (query.dir ?? first) === 'asc' ? 'ASC' : 'DESC';
    const viewer = `lower(display_name) ${dir}, user_id ${dir}, platform ${dir}`;
    const value =
      type === 'number'
        ? 'CAST(value AS REAL)'
        : type === 'text'
          ? "lower(json_extract(value, '$'))"
          : 'value';
    const order =
      sort === 'value' ? `${value} ${dir}, lower(display_name), user_id, platform` : viewer;
    return this.#sqlite
      .prepare<
        [string, string, number, number],
        { platform: string; user_id: string; display_name: string; value: string }
      >(
        'SELECT platform, user_id, display_name, value FROM petalbot_flow_variable_values ' +
          `WHERE variable_id = ? AND lower(display_name) LIKE ? ORDER BY ${order} LIMIT ? OFFSET ?`,
      )
      .all(id, search, query.limit ?? 50, query.offset ?? 0)
      .map((row) => ({
        platform: row.platform,
        userId: row.user_id,
        displayName: row.display_name,
        value: JSON.parse(row.value) as VariableValue,
      }));
  }

  onChange(listener: (change: VariableChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #change(
    id: string,
    viewer: ViewerKey | undefined,
    next: (previous: VariableValue) => VariableValue,
  ): VariableValue {
    const result = this.#sqlite.transaction(() => {
      const previous = this.read(id, viewer);
      const value = next(previous);
      const json = JSON.stringify(value);
      if (viewer === undefined) {
        this.#sqlite
          .prepare<[string, string]>('UPDATE petalbot_flow_variables SET value = ? WHERE id = ?')
          .run(json, id);
      } else {
        this.#sqlite
          .prepare<[string, string, string, string, string]>(
            'INSERT INTO petalbot_flow_variable_values (variable_id, platform, user_id, display_name, value) ' +
              'VALUES (?, ?, ?, ?, ?) ON CONFLICT (variable_id, platform, user_id) DO UPDATE SET ' +
              // A write without a display name keeps the stored one (a new row starts with the id).
              (viewer.displayName === undefined
                ? 'value = excluded.value'
                : 'value = excluded.value, display_name = excluded.display_name'),
          )
          .run(id, viewer.platform, viewer.id, viewer.displayName ?? viewer.id, json);
      }
      return { previous, value };
    })();
    const change: VariableChange = {
      variableId: id,
      ...(viewer === undefined ? {} : { viewer: viewer as Viewer }),
      value: result.value,
      previous: result.previous,
    };
    for (const listener of [...this.#listeners]) listener(change);
    return result.value;
  }

  #require(id: string): Variable {
    const variable = this.get(id);
    if (variable === undefined) throw new Error(`Unknown variable "${id}"`);
    return variable;
  }

  #global(id: string): VariableValue | undefined {
    const row = this.#sqlite
      .prepare<[string], { value: string | null }>(
        'SELECT value FROM petalbot_flow_variables WHERE id = ?',
      )
      .get(id);
    return row?.value == null ? undefined : (JSON.parse(row.value) as VariableValue);
  }

  #viewerValue(id: string, viewer: ViewerKey): VariableValue | undefined {
    const row = this.#sqlite
      .prepare<[string, string, string], { value: string }>(
        'SELECT value FROM petalbot_flow_variable_values WHERE variable_id = ? AND platform = ? AND user_id = ?',
      )
      .get(id, viewer.platform, viewer.id);
    return row === undefined ? undefined : (JSON.parse(row.value) as VariableValue);
  }

  #dropValues(id: string): void {
    this.#sqlite
      .prepare<[string]>('DELETE FROM petalbot_flow_variable_values WHERE variable_id = ?')
      .run(id);
    this.#sqlite
      .prepare<[string]>('UPDATE petalbot_flow_variables SET value = NULL WHERE id = ?')
      .run(id);
  }
}
