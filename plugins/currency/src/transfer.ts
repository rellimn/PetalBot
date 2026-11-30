/**
 * Import and export of one currency's balances (`petalbot-currency` version 1). An import is
 * previewed first: entries are checked, names without an id are looked up on their platform in
 * the background, and the preview is kept in memory until it is applied, dropped or expires.
 * Applying writes exactly what the preview found, in one transaction.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt } from 'drizzle-orm';
import type { Actor, Viewer } from '@petalbot/sdk';
import type { CurrencyDb, StoredCurrency } from './currencies.ts';
import { balances, unclaimed } from './db/schema.ts';
import { balanceOf, writeChange } from './ledger.ts';
import { ImportEntry, MAX_AMOUNT, type ImportPreview } from './model.ts';
import { addUnclaimed } from './unclaimed.ts';

/** Names per `chat.findViewers` call. */
export const LOOKUP_BATCH = 500;
/** A preview is dropped this long after it was last used. */
export const PREVIEW_TTL_MS = 10 * 60_000;
/** At most this many previews are kept; a new one drops the oldest. */
export const MAX_PREVIEWS = 3;
const SHOWN_INVALID = 5;

export interface PreviewDeps {
  readonly connections: () => Promise<
    readonly { readonly id: string; readonly platform: string }[]
  >;
  readonly findViewers: (
    connection: string,
    names: readonly string[],
  ) => Promise<
    | { readonly kind: 'found'; readonly viewers: readonly Viewer[] }
    | { readonly kind: 'unsupported' }
    | { readonly kind: 'failed'; readonly message: string }
  >;
  readonly now: () => number;
}

/** What an import writes: balances by `platform:id`, unclaimed ones by `platform:login`. */
export interface ImportPlan {
  readonly balances: ReadonlyMap<string, { readonly viewer: Viewer; readonly amount: number }>;
  readonly unclaimed: ReadonlyMap<
    string,
    {
      readonly platform: string;
      readonly login: string;
      readonly displayName: string | null;
      readonly amount: number;
    }
  >;
}

type State =
  | { readonly phase: 'looking-up'; done: number; readonly total: number; platform?: string }
  | { readonly phase: 'failed'; readonly message: string }
  | { readonly phase: 'ready'; readonly plan: ImportPlan };

interface Kept {
  readonly currency: string;
  readonly started: number;
  lastUse: number;
  state: State;
  readonly invalid: readonly string[];
  readonly settled: Promise<void>;
  /** Evicted or dropped: its lookups stop. */
  stopped: boolean;
}

const FIELD_TEXT: Readonly<Record<string, string>> = {
  platform: 'platform must be a platform id like twitch',
  id: 'id must be a text',
  login: 'login must be 1 to 60 characters',
  displayName: 'displayName must be up to 60 characters',
  amount: `amount must be a whole number from 0 to ${MAX_AMOUNT.toLocaleString('en')}`,
};

/** An entry's first problem in plain words ("needs an id or a login"). */
function entryProblem(
  issue: { readonly code: string; readonly path: readonly PropertyKey[] } | undefined,
): string {
  const field = issue?.path[0];
  if (typeof field === 'string' && Object.hasOwn(FIELD_TEXT, field)) {
    return FIELD_TEXT[field] ?? 'is not a balance';
  }
  // The refine; anything else (a row that isn't an object) isn't a balance at all.
  return issue?.code === 'custom' ? 'needs an id or a login' : 'is not a balance';
}

/** The entries an import can use and the ones it can't (numbered from 1). */
export function readEntries(rows: readonly unknown[]): {
  entries: ImportEntry[];
  invalid: string[];
} {
  const entries: ImportEntry[] = [];
  const invalid: string[] = [];
  rows.forEach((row, index) => {
    const parsed = ImportEntry.safeParse(row);
    if (!parsed.success) {
      invalid.push(
        `Entry ${(index + 1).toLocaleString('en')}: ${entryProblem(parsed.error.issues[0])}`,
      );
      return;
    }
    // Empty balances carry nothing.
    if (parsed.data.amount > 0) entries.push(parsed.data);
  });
  return { entries, invalid };
}

export class ImportPreviews {
  readonly #deps: PreviewDeps;
  readonly #kept = new Map<string, Kept>();

  constructor(deps: PreviewDeps) {
    this.#deps = deps;
  }

  /** Starts a preview of `rows` for `currency`; names are looked up in the background. */
  start(currency: string, rows: readonly unknown[]): string {
    const id = randomUUID();
    const now = this.#deps.now();
    const { entries, invalid } = readEntries(rows);
    // Names to look up: one per platform and login, however often it is listed.
    const lookups = new Set(
      entries.flatMap((entry) =>
        entry.id === undefined && entry.login !== undefined
          ? [`${entry.platform}:${entry.login.toLowerCase()}`]
          : [],
      ),
    ).size;
    const kept: Kept = {
      currency,
      started: now,
      lastUse: now,
      state: { phase: 'looking-up', done: 0, total: lookups },
      invalid,
      stopped: false,
      settled: Promise.resolve().then(async () => {
        try {
          kept.state = await this.#plan(entries, kept);
        } catch (error) {
          // A lookup that timed out or a chat plugin that stopped: the preview ends, never hangs.
          const why = error instanceof Error ? error.message : String(error);
          kept.state = { phase: 'failed', message: `Looking up names failed: ${why}` };
        }
      }),
    };
    this.#kept.set(id, kept);
    const oldest = [...this.#kept.entries()].sort((a, b) => a[1].started - b[1].started);
    while (oldest.length > MAX_PREVIEWS) {
      const dropped = oldest.shift();
      if (dropped !== undefined) this.drop(dropped[0]);
    }
    return id;
  }

  /** Resolves when the preview's lookups are done (or failed). */
  async settled(id: string): Promise<void> {
    await this.#kept.get(id)?.settled;
  }

  /** The currency a preview is for. */
  currencyOf(id: string): string | undefined {
    return this.#live(id)?.currency;
  }

  /** The preview's counts; `skipBelow` leaves smaller balances out. Undefined: expired. */
  get(id: string, skipBelow = 0): ImportPreview | undefined {
    const kept = this.#live(id);
    if (kept === undefined) return undefined;
    const { state } = kept;
    if (state.phase === 'looking-up') return { ...state };
    if (state.phase === 'failed') return state;
    const big = (amount: number) => amount >= skipBelow;
    const amounts = (map: ReadonlyMap<string, { readonly amount: number }>) =>
      [...map.values()].map((value) => value.amount);
    const matched = amounts(state.plan.balances);
    const waiting = amounts(state.plan.unclaimed);
    return {
      phase: 'ready',
      matched: matched.filter(big).length,
      unclaimed: waiting.filter(big).length,
      skipped: [...matched, ...waiting].filter((amount) => !big(amount)).length,
      invalid: kept.invalid.length,
      invalidLines: kept.invalid.slice(0, SHOWN_INVALID),
    };
  }

  /** What the import would write, once the lookups are done. */
  plan(id: string): ImportPlan | undefined {
    const state = this.#live(id)?.state;
    return state?.phase === 'ready' ? state.plan : undefined;
  }

  drop(id: string): void {
    const kept = this.#kept.get(id);
    if (kept !== undefined) kept.stopped = true;
    this.#kept.delete(id);
  }

  #live(id: string): Kept | undefined {
    const kept = this.#kept.get(id);
    if (kept === undefined) return undefined;
    const now = this.#deps.now();
    if (now - kept.lastUse > PREVIEW_TTL_MS) {
      this.#kept.delete(id);
      return undefined;
    }
    kept.lastUse = now;
    return kept;
  }

  async #plan(entries: readonly ImportEntry[], kept: Kept): Promise<State> {
    const connections = await this.#deps.connections();
    const connectionOf = (platform: string) =>
      connections.find((connection) => connection.platform === platform)?.id;
    const plan = {
      balances: new Map<string, { viewer: Viewer; amount: number }>(),
      unclaimed: new Map<
        string,
        { platform: string; login: string; displayName: string | null; amount: number }
      >(),
    };
    const addBalance = (viewer: Viewer, amount: number) => {
      const key = `${viewer.platform}:${viewer.id}`;
      const current = plan.balances.get(key);
      plan.balances.set(key, {
        viewer: current?.viewer ?? viewer,
        amount: (current?.amount ?? 0) + amount,
      });
    };
    const addWaiting = (entry: ImportEntry & { readonly login: string }) => {
      const login = entry.login.toLowerCase();
      const key = `${entry.platform}:${login}`;
      const current = plan.unclaimed.get(key);
      plan.unclaimed.set(key, {
        platform: entry.platform,
        login,
        displayName: current?.displayName ?? entry.displayName ?? null,
        // Several rows of one login never pass what a balance can hold.
        amount: Math.min((current?.amount ?? 0) + entry.amount, MAX_AMOUNT),
      });
    };

    const byPlatform = new Map<string, (ImportEntry & { readonly login: string })[]>();
    for (const entry of entries) {
      if (entry.id !== undefined) {
        const login = entry.login ?? entry.id;
        addBalance(
          {
            id: entry.id,
            login,
            displayName: entry.displayName ?? login,
            platform: entry.platform,
            connection: connectionOf(entry.platform) ?? '',
          },
          entry.amount,
        );
      } else if (entry.login !== undefined) {
        const list = byPlatform.get(entry.platform) ?? [];
        list.push({ ...entry, login: entry.login });
        byPlatform.set(entry.platform, list);
      }
    }

    let done = 0;
    const progress = (platform?: string) => {
      if (kept.state.phase !== 'looking-up') return;
      kept.state.done = done;
      if (platform !== undefined) kept.state.platform = platform;
    };
    for (const [platform, list] of byPlatform) {
      const connection = connectionOf(platform);
      const names = [...new Set(list.map((entry) => entry.login.toLowerCase()))];
      const found = new Map<string, Viewer>();
      let looked = 0;
      // Without a connection (or lookups) on the platform, every name stays unclaimed.
      for (let start = 0; connection !== undefined && start < names.length; start += LOOKUP_BATCH) {
        if (kept.stopped) return { phase: 'failed', message: 'This preview was replaced' };
        progress(platform);
        const batch = names.slice(start, start + LOOKUP_BATCH);
        const answer = await this.#deps.findViewers(connection, batch);
        if (answer.kind === 'failed') return { phase: 'failed', message: answer.message };
        if (answer.kind === 'unsupported') break;
        for (const viewer of answer.viewers) found.set(viewer.login.toLowerCase(), viewer);
        done += batch.length;
        looked += batch.length;
        progress();
      }
      // Names that weren't looked up (no connection, no lookups) are done too.
      done += names.length - looked;
      progress();
      for (const entry of list) {
        const viewer = found.get(entry.login.toLowerCase());
        if (viewer === undefined) addWaiting(entry);
        else addBalance(viewer, entry.amount);
      }
    }
    return { phase: 'ready', plan };
  }
}

/**
 * Writes an import in one transaction: Add adds to the balances as they are now; Replace sets
 * every balance of the currency to 0 and deletes its unclaimed ones first. Every balance that
 * changes gets a kept `import` entry. Nothing is written when a balance would pass the maximum.
 */
export function applyImport(
  db: CurrencyDb,
  plan: ImportPlan,
  input: {
    readonly currency: string;
    readonly mode: 'add' | 'replace';
    readonly actor: Actor;
    readonly skipBelow?: number | undefined;
  },
  now: number,
):
  | { readonly ok: true; readonly imported: number }
  | { readonly ok: false; readonly error: 'too-large'; readonly viewer: string } {
  const skipBelow = input.skipBelow ?? 0;
  const op = { currency: input.currency, actor: input.actor, keep: true };
  const imported = [...plan.balances.values()]
    .filter((entry) => entry.amount >= skipBelow)
    .map((entry) => ({ ...entry, viewer: knownViewer(db, entry.viewer) }));
  const waiting = [...plan.unclaimed.values()].filter((entry) => entry.amount >= skipBelow);
  return db.transaction(() => {
    const replace = input.mode === 'replace';
    const next = new Map<string, number>();
    for (const { viewer, amount } of imported) {
      const before = replace ? 0 : balanceOf(db, input.currency, viewer.platform, viewer.id);
      if (before + amount > MAX_AMOUNT) {
        return { ok: false, error: 'too-large', viewer: viewer.displayName } as const;
      }
      next.set(`${viewer.platform}:${viewer.id}`, before + amount);
    }
    if (replace) {
      const held = db
        .select()
        .from(balances)
        .where(and(eq(balances.currencyId, input.currency), gt(balances.amount, 0)))
        .all();
      for (const row of held) {
        if (next.has(`${row.platform}:${row.userId}`)) continue;
        const viewer = {
          id: row.userId,
          login: row.login,
          displayName: row.displayName,
          platform: row.platform,
          connection: row.connection,
        };
        writeChange(db, op, viewer, row.amount, 0, 'import', now);
      }
      db.delete(unclaimed).where(eq(unclaimed.currencyId, input.currency)).run();
    }
    for (const { viewer } of imported) {
      const before = balanceOf(db, input.currency, viewer.platform, viewer.id);
      const after = next.get(`${viewer.platform}:${viewer.id}`) ?? before;
      writeChange(db, op, viewer, before, after, 'import', now);
    }
    addUnclaimed(db, input.currency, waiting, now);
    return { ok: true, imported: imported.length + waiting.length } as const;
  });
}

/**
 * The viewer with the names the bot already knows for them (their newest balance row in any
 * currency): a file's names may be outdated or only an id.
 */
function knownViewer(db: CurrencyDb, viewer: Viewer): Viewer {
  const row = db
    .select({
      login: balances.login,
      displayName: balances.displayName,
      connection: balances.connection,
    })
    .from(balances)
    .where(and(eq(balances.platform, viewer.platform), eq(balances.userId, viewer.id)))
    .orderBy(desc(balances.updatedAt))
    .limit(1)
    .get();
  return row === undefined ? viewer : { ...viewer, ...row };
}

/** The export file of a currency: balances above 0, then unclaimed ones (by login). */
export function exportFile(db: CurrencyDb, currency: StoredCurrency) {
  const held = db
    .select()
    .from(balances)
    .where(and(eq(balances.currencyId, currency.id), gt(balances.amount, 0)))
    .all();
  const waiting = db.select().from(unclaimed).where(eq(unclaimed.currencyId, currency.id)).all();
  return {
    format: 'petalbot-currency' as const,
    version: 1 as const,
    currency: {
      name: currency.name,
      singular: currency.singular,
      plural: currency.plural,
      group: currency.group,
    },
    balances: [
      ...held.map((row) => ({
        platform: row.platform,
        id: row.userId,
        login: row.login,
        displayName: row.displayName,
        amount: row.amount,
      })),
      ...waiting.map((row) => ({ platform: row.platform, login: row.login, amount: row.amount })),
    ],
  };
}

/** `<name>-<YYYY-MM-DD>.json`, with characters outside `A-Za-z0-9 _-` replaced by `-`. */
export function exportFileName(name: string, now: number): string {
  const day = new Date(now).toISOString().slice(0, 10);
  return `${name.replace(/[^A-Za-z0-9 _-]/g, '-')}-${day}.json`;
}
