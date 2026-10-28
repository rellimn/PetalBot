import { localTimeZone } from '@petalbot/flows';
import type { Sqlite } from '../storage/database.ts';
import type { PermissionStore } from '../storage/permission-store.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS petalbot_core_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Replaced by permissions; read once by {@link migrateModsMayEdit}. */
const LEGACY_MODS_MAY_EDIT = 'flows.modsMayEdit';
const ACTIVE_THEME = 'themes.active';
const TIME_ZONE = 'instance.timeZone';

/**
 * A zone name Intl accepts. Not checked against `Intl.supportedValuesOf`: that list holds one
 * name per zone (`Europe/Kiev`), and browsers may offer the other (`Europe/Kyiv`).
 */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Instance settings of the core itself (not of a plugin). */
export class CoreSettings {
  readonly #read;
  readonly #write;
  readonly #remove;

  constructor(sqlite: Sqlite) {
    sqlite.exec(SCHEMA);
    this.#read = sqlite.prepare<[string], { value: string }>(
      'SELECT value FROM petalbot_core_settings WHERE key = ?',
    );
    this.#write = sqlite.prepare<[string, string]>(
      'INSERT INTO petalbot_core_settings (key, value) VALUES (?, ?) ' +
        'ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    );
    this.#remove = sqlite.prepare<[string]>('DELETE FROM petalbot_core_settings WHERE key = ?');
  }

  /** The old "Mods may edit flows" setting, if stored; forgets it. */
  takeLegacyModsMayEdit(): boolean | undefined {
    const stored = this.#read.get(LEGACY_MODS_MAY_EDIT)?.value;
    this.#remove.run(LEGACY_MODS_MAY_EDIT);
    return stored === undefined ? undefined : stored === 'true';
  }

  /** The active stream theme's id; undefined until the owner picks one. */
  activeTheme(): string | undefined {
    return this.#read.get(ACTIVE_THEME)?.value;
  }

  setActiveTheme(id: string): void {
    this.#write.run(ACTIVE_THEME, id);
  }

  /** The zone times are read and shown in: the stored one, else the server's own. */
  timeZone(): string {
    const stored = this.#read.get(TIME_ZONE)?.value;
    return stored !== undefined && isTimeZone(stored) ? stored : localTimeZone();
  }

  setTimeZone(zone: string): void {
    this.#write.run(TIME_ZONE, zone);
  }
}

/** The permissions the old "Mods may edit flows" setting covered. */
const LEGACY_PERMISSIONS = ['core.editFlows', 'core.editVariables', 'commands.editCommands'];

/** Moves a stored "Mods may edit flows" into the permissions it covered, keeping existing grants. */
export function migrateModsMayEdit(settings: CoreSettings, permissions: PermissionStore): void {
  const mods = settings.takeLegacyModsMayEdit();
  if (mods === undefined) return;
  for (const name of LEGACY_PERMISSIONS) {
    if (permissions.get(name) === undefined) permissions.set(name, mods);
  }
}
