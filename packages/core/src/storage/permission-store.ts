import type { Sqlite } from './database.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS petalbot_permissions (
  name TEXT PRIMARY KEY,
  mods INTEGER NOT NULL
);
`;

/** Which permissions owners granted to mods, by qualified name; missing means "the default". */
export class PermissionStore {
  readonly #select;
  readonly #upsert;

  constructor(sqlite: Sqlite) {
    sqlite.exec(SCHEMA);
    this.#select = sqlite.prepare<[string], { mods: number }>(
      'SELECT mods FROM petalbot_permissions WHERE name = ?',
    );
    this.#upsert = sqlite.prepare<[string, number]>(
      'INSERT INTO petalbot_permissions (name, mods) VALUES (?, ?) ' +
        'ON CONFLICT (name) DO UPDATE SET mods = excluded.mods',
    );
  }

  get(name: string): boolean | undefined {
    const row = this.#select.get(name);
    return row === undefined ? undefined : row.mods === 1;
  }

  set(name: string, mods: boolean): void {
    this.#upsert.run(name, mods ? 1 : 0);
  }
}
