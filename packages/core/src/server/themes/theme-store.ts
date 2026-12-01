import { ulid } from 'ulid';
import type { z } from 'zod';
import { once } from '../../disposer-scope.ts';
import type { CoreSettings } from '../../flows/core-settings.ts';
import type { Sqlite } from '../../storage/database.ts';
import {
  BUILT_IN_THEME_ID,
  BUILT_IN_THEME_NAME,
  BUILT_IN_VALUES,
  InstanceTheme,
  MAX_OWN_TOKENS,
  MAX_THEMES,
  OwnToken,
  OwnTokenName,
  ThemeName,
  TokenKind,
  TokenValue,
} from './tokens.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS petalbot_stream_themes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  "values" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS petalbot_stream_tokens (
  name TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS petalbot_overlay_themes (
  instance_id TEXT PRIMARY KEY,
  pinned TEXT,
  overrides TEXT NOT NULL
);
`;

/** A stream theme. `values` holds every fixed and own token. */
export interface Theme {
  readonly id: string;
  readonly name: string;
  readonly builtIn: boolean;
  readonly values: Readonly<Record<string, string>>;
}

export type ThemeErrorCode =
  'not-found' | 'name-taken' | 'read-only' | 'in-use' | 'too-many' | 'invalid';

export class ThemeError extends Error {
  readonly code: ThemeErrorCode;
  /** For `in-use`: the overlay instances that pin the theme. */
  readonly instances: readonly string[];

  constructor(code: ThemeErrorCode, message: string, instances: readonly string[] = []) {
    super(message);
    this.name = 'ThemeError';
    this.code = code;
    this.instances = instances;
  }
}

interface ThemeRow {
  readonly id: string;
  readonly name: string;
  readonly values: string;
}

interface InstanceRow {
  readonly pinned: string | null;
  readonly overrides: string;
}

function check<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ThemeError('invalid', result.error.issues[0]?.message ?? 'Invalid value');
  }
  return result.data;
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Stream themes (`petalbot_stream_themes`), own tokens (`petalbot_stream_tokens`), the active
 * theme (a core setting) and each overlay instance's theme setting (`petalbot_overlay_themes`).
 * The built-in theme lives in code and is read-only. A stored theme without a value for an own
 * token uses the token's starting value, as the built-in theme does.
 */
export class ThemeStore {
  readonly #sqlite: Sqlite;
  readonly #settings: CoreSettings;
  readonly #listeners = new Set<() => void>();

  constructor(sqlite: Sqlite, settings: CoreSettings) {
    sqlite.exec(SCHEMA);
    this.#sqlite = sqlite;
    this.#settings = settings;
  }

  /** The built-in theme first, then by name. */
  list(): Theme[] {
    const tokens = this.ownTokens();
    const stored = this.#rows()
      .map((row) => this.#theme(row, tokens))
      .sort((a, b) => a.name.localeCompare(b.name));
    return [this.#builtIn(tokens), ...stored];
  }

  get(id: string): Theme | undefined {
    const tokens = this.ownTokens();
    if (id === BUILT_IN_THEME_ID) return this.#builtIn(tokens);
    const row = this.#row(id);
    return row === undefined ? undefined : this.#theme(row, tokens);
  }

  /** The active theme; the built-in one when none was picked or the picked one is gone. */
  activeId(): string {
    const id = this.#settings.activeTheme();
    return id !== undefined && this.get(id) !== undefined ? id : BUILT_IN_THEME_ID;
  }

  setActive(id: string): void {
    this.#require(id);
    this.#settings.setActiveTheme(id);
    this.#changed();
  }

  /** A new theme with the values of `from` (default: the built-in theme). */
  create(name: string, from: string = BUILT_IN_THEME_ID): Theme {
    const trimmed = check(ThemeName, name);
    const source = this.#require(from);
    if (this.#rows().length >= MAX_THEMES) {
      throw new ThemeError('too-many', `At most ${String(MAX_THEMES)} themes`);
    }
    this.#checkName(trimmed, undefined);
    const id = ulid();
    this.#sqlite
      .prepare('INSERT INTO petalbot_stream_themes (id, name, "values") VALUES (?, ?, ?)')
      .run(id, trimmed, JSON.stringify(source.values));
    this.#changed();
    return this.#require(id);
  }

  /** Renames and/or changes values; given values replace those tokens only. */
  update(
    id: string,
    changes: { readonly name?: string; readonly values?: Record<string, string> },
  ): Theme {
    const current = this.#require(id);
    if (current.builtIn) throw new ThemeError('read-only', 'The built-in theme cannot be changed');
    const name = changes.name === undefined ? current.name : check(ThemeName, changes.name);
    if (changes.name !== undefined) this.#checkName(name, id);
    const values = { ...current.values };
    for (const [token, value] of Object.entries(changes.values ?? {})) {
      if (!Object.hasOwn(values, token))
        throw new ThemeError('invalid', `Unknown token "${token}"`);
      values[token] = check(TokenValue, value);
    }
    this.#sqlite
      .prepare('UPDATE petalbot_stream_themes SET name = ?, "values" = ? WHERE id = ?')
      .run(name, JSON.stringify(values), id);
    this.#changed();
    return this.#require(id);
  }

  /** Refused for the built-in theme, the active theme and themes an overlay pins. */
  remove(id: string): void {
    const theme = this.#require(id);
    if (theme.builtIn) throw new ThemeError('read-only', 'The built-in theme cannot be deleted');
    if (this.activeId() === id) {
      throw new ThemeError('in-use', 'It is the active theme; make another theme active first');
    }
    const pinning = this.pinnedBy(id);
    if (pinning.length > 0) {
      throw new ThemeError('in-use', 'Overlays use this theme', pinning);
    }
    this.#sqlite.prepare('DELETE FROM petalbot_stream_themes WHERE id = ?').run(id);
    this.#changed();
  }

  ownTokens(): OwnToken[] {
    return this.#sqlite
      .prepare<[], OwnToken>(
        'SELECT name, kind, value FROM petalbot_stream_tokens ORDER BY position, name',
      )
      .all()
      .map((row) => ({ name: row.name, kind: row.kind, value: row.value }));
  }

  /** Every theme gets the token with its starting `value`. */
  addToken(token: OwnToken): void {
    const parsed = check(OwnToken, token);
    const tokens = this.ownTokens();
    if (tokens.some((existing) => existing.name === parsed.name)) {
      throw new ThemeError('name-taken', `There already is a token "${parsed.name}"`);
    }
    if (tokens.length >= MAX_OWN_TOKENS) {
      throw new ThemeError('too-many', `At most ${String(MAX_OWN_TOKENS)} own tokens`);
    }
    this.#sqlite
      .prepare(
        'INSERT INTO petalbot_stream_tokens (name, kind, value, position) ' +
          'VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM petalbot_stream_tokens))',
      )
      .run(parsed.name, parsed.kind, parsed.value);
    this.#changed();
  }

  /** Renames (carrying theme values and overrides along) and/or changes the kind. */
  updateToken(name: string, changes: { readonly name?: string; readonly kind?: TokenKind }): void {
    const current = this.#requireToken(name);
    const kind = changes.kind === undefined ? current.kind : check(TokenKind, changes.kind);
    const next = changes.name === undefined ? name : check(OwnTokenName, changes.name);
    if (next !== name && this.ownTokens().some((token) => token.name === next)) {
      throw new ThemeError('name-taken', `There already is a token "${next}"`);
    }
    this.#sqlite.transaction(() => {
      this.#sqlite
        .prepare('UPDATE petalbot_stream_tokens SET name = ?, kind = ? WHERE name = ?')
        .run(next, kind, name);
      if (next !== name) this.#rewriteKeys(name, next);
    })();
    this.#changed();
  }

  /** Removes the token with its theme values and overrides. */
  removeToken(name: string): void {
    this.#requireToken(name);
    this.#sqlite.transaction(() => {
      this.#sqlite.prepare('DELETE FROM petalbot_stream_tokens WHERE name = ?').run(name);
      this.#rewriteKeys(name, undefined);
    })();
    this.#changed();
  }

  instance(id: string): InstanceTheme {
    const row = this.#sqlite
      .prepare<[string], InstanceRow>(
        'SELECT pinned, overrides FROM petalbot_overlay_themes WHERE instance_id = ?',
      )
      .get(id);
    return row === undefined
      ? { pinned: null, overrides: {} }
      : { pinned: row.pinned, overrides: JSON.parse(row.overrides) as Record<string, string> };
  }

  /** Throws what `setInstance` would throw for the setting, without storing anything. */
  checkInstance(setting: InstanceTheme): InstanceTheme {
    const parsed = check(InstanceTheme, setting);
    if (parsed.pinned !== null) this.#require(parsed.pinned);
    const known = this.#builtIn(this.ownTokens()).values;
    for (const token of Object.keys(parsed.overrides)) {
      if (!Object.hasOwn(known, token)) throw new ThemeError('invalid', `Unknown token "${token}"`);
    }
    return parsed;
  }

  setInstance(id: string, setting: InstanceTheme): void {
    const parsed = this.checkInstance(setting);
    this.#sqlite
      .prepare(
        'INSERT INTO petalbot_overlay_themes (instance_id, pinned, overrides) VALUES (?, ?, ?) ' +
          'ON CONFLICT (instance_id) DO UPDATE SET pinned = excluded.pinned, ' +
          'overrides = excluded.overrides',
      )
      .run(id, parsed.pinned, JSON.stringify(parsed.overrides));
    this.#changed();
  }

  /** Drops a revoked instance's setting; changes nothing on stream, so no notification. */
  forgetInstance(id: string): void {
    this.#sqlite.prepare('DELETE FROM petalbot_overlay_themes WHERE instance_id = ?').run(id);
  }

  /** The instances that pin the theme. */
  pinnedBy(themeId: string): string[] {
    return this.#sqlite
      .prepare<[string], { instance_id: string }>(
        'SELECT instance_id FROM petalbot_overlay_themes WHERE pinned = ? ORDER BY instance_id',
      )
      .all(themeId)
      .map((row) => row.instance_id);
  }

  /** A theme's tokens; the active theme's when `themeId` is missing or unknown. */
  tokensOf(themeId?: string): Record<string, string> {
    const theme =
      (themeId === undefined ? undefined : this.get(themeId)) ?? this.#require(this.activeId());
    return { ...theme.values };
  }

  /** The instance's tokens: its theme (pinned, else active; a gone pin: active) plus overrides. */
  tokensFor(instanceId: string): Record<string, string> {
    const setting = this.instance(instanceId);
    const theme =
      (setting.pinned === null ? undefined : this.get(setting.pinned)) ??
      this.#require(this.activeId());
    return { ...theme.values, ...setting.overrides };
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return once(() => {
      this.#listeners.delete(listener);
    });
  }

  #rows(): ThemeRow[] {
    return this.#sqlite
      .prepare<[], ThemeRow>('SELECT id, name, "values" FROM petalbot_stream_themes')
      .all();
  }

  #row(id: string): ThemeRow | undefined {
    return this.#sqlite
      .prepare<[string], ThemeRow>(
        'SELECT id, name, "values" FROM petalbot_stream_themes WHERE id = ?',
      )
      .get(id);
  }

  #builtIn(tokens: readonly OwnToken[]): Theme {
    const values: Record<string, string> = { ...BUILT_IN_VALUES };
    for (const token of tokens) values[token.name] = token.value;
    return { id: BUILT_IN_THEME_ID, name: BUILT_IN_THEME_NAME, builtIn: true, values };
  }

  /** Stored values for known tokens only, own tokens filled with their starting value. */
  #theme(row: ThemeRow, tokens: readonly OwnToken[]): Theme {
    const stored = JSON.parse(row.values) as Record<string, string>;
    const values: Record<string, string> = {};
    for (const [name, fallback] of Object.entries(this.#builtIn(tokens).values)) {
      values[name] = Object.hasOwn(stored, name) ? (stored[name] ?? fallback) : fallback;
    }
    return { id: row.id, name: row.name, builtIn: false, values };
  }

  #require(id: string): Theme {
    const theme = this.get(id);
    if (theme === undefined) throw new ThemeError('not-found', `Unknown stream theme "${id}"`);
    return theme;
  }

  #requireToken(name: string): OwnToken {
    const token = this.ownTokens().find((candidate) => candidate.name === name);
    if (token === undefined) throw new ThemeError('not-found', `Unknown token "${name}"`);
    return token;
  }

  #checkName(name: string, except: string | undefined): void {
    const taken =
      sameName(name, BUILT_IN_THEME_NAME) ||
      this.#rows().some((row) => row.id !== except && sameName(row.name, name));
    if (taken) throw new ThemeError('name-taken', `There already is a theme "${name}"`);
  }

  /** Renames (`to`) or drops (`to` undefined) a token key in stored values and overrides. */
  #rewriteKeys(from: string, to: string | undefined): void {
    const move = (record: Record<string, string>): Record<string, string> => {
      const next: Record<string, string> = {};
      for (const [key, value] of Object.entries(record)) {
        if (key !== from) next[key] = value;
        else if (to !== undefined) next[to] = value;
      }
      return next;
    };
    const updateTheme = this.#sqlite.prepare(
      'UPDATE petalbot_stream_themes SET "values" = ? WHERE id = ?',
    );
    for (const row of this.#rows()) {
      updateTheme.run(
        JSON.stringify(move(JSON.parse(row.values) as Record<string, string>)),
        row.id,
      );
    }
    const instances = this.#sqlite
      .prepare<[], { instance_id: string; overrides: string }>(
        'SELECT instance_id, overrides FROM petalbot_overlay_themes',
      )
      .all();
    const updateInstance = this.#sqlite.prepare(
      'UPDATE petalbot_overlay_themes SET overrides = ? WHERE instance_id = ?',
    );
    for (const row of instances) {
      updateInstance.run(
        JSON.stringify(move(JSON.parse(row.overrides) as Record<string, string>)),
        row.instance_id,
      );
    }
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
