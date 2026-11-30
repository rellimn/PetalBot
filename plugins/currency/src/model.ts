/**
 * The shapes currencies are stored and listed in, shared by the server, the panel and other
 * plugins.
 *
 * Runs everywhere: imports only zod and @petalbot/sdk.
 */
import { z } from 'zod';
import { Actor, PlatformId, Viewer, time } from '@petalbot/sdk';

/** Balances are whole numbers that stay exact in JavaScript. */
export const MAX_AMOUNT = Number.MAX_SAFE_INTEGER;
export const Amount = z.number().int().min(0).max(MAX_AMOUNT);

/** Earn while watching: every viewer gets `amount` every `minutes` while the show is live. */
export const Earning = z.object({
  enabled: z.boolean().default(false),
  amount: z.number().int().min(1).max(1_000_000).default(10),
  minutes: z.number().int().min(1).max(60).default(5),
  /** Extra for viewers who chatted within the last `minutes`. */
  chatterBonus: z.number().int().min(0).max(1_000_000).default(0),
  /** Extra for subscribers; adds to the chatter bonus. */
  subscriberBonus: z.number().int().min(0).max(1_000_000).default(0),
});
export type Earning = z.output<typeof Earning>;

/** Everything about a currency a user sets. */
export const CurrencyInput = z.object({
  name: z.string().trim().min(1).max(40),
  singular: z.string().trim().min(1).max(30),
  plural: z.string().trim().min(1).max(30),
  /** Lists group by it; null (or empty, stored as null) means none. */
  group: z.string().trim().max(30).nullable().default(null),
  /** Viewers may give it with `!give`. */
  gifts: z.boolean().default(true),
  /** Mods may adjust balances (owners and mods with Edit and delete currencies always may). */
  modsAdjust: z.boolean().default(false),
  earning: Earning.prefault({}),
});
export type CurrencyInput = z.output<typeof CurrencyInput>;

export const Currency = CurrencyInput.extend({
  id: z.string(),
  archived: z.boolean(),
  /** Chat commands without a currency use it. */
  isDefault: z.boolean(),
  /** Viewers with a balance above 0. */
  holders: z.number().int(),
});
export type Currency = z.output<typeof Currency>;

export const CurrencySettings = z.object({
  defaultCurrency: z.string().nullable(),
  /** History entries older than this are removed, except changes people made and imports. */
  retentionDays: z.number().int().min(7).max(3650),
  /** Logins that never earn while watching (other bots). */
  ignoreNames: z.array(z.string().trim().toLowerCase().min(1).max(60)).max(100),
});
export type CurrencySettings = z.output<typeof CurrencySettings>;

export const DEFAULT_IGNORE = ['streamelements', 'nightbot', 'streamlabs', 'moobot', 'fossabot'];

export const DEFAULT_SETTINGS: CurrencySettings = {
  defaultCurrency: null,
  retentionDays: 365,
  ignoreNames: DEFAULT_IGNORE,
};

/** What a history entry records. */
export const HistoryKind = z.enum([
  'add',
  'spend',
  'set',
  'transfer-in',
  'transfer-out',
  'watching',
  'import',
  'claim',
]);
export type HistoryKind = z.output<typeof HistoryKind>;

export const HistoryEntry = z.object({
  id: z.number().int(),
  delta: z.number().int(),
  after: Amount,
  kind: HistoryKind,
  actor: Actor,
  reason: z.string().nullable(),
  /** For watching entries: when the show last paid. */
  at: time(),
});
export type HistoryEntry = z.output<typeof HistoryEntry>;

export const TopEntry = z.object({ rank: z.number().int(), user: Viewer, amount: Amount });
export type TopEntry = z.output<typeof TopEntry>;

/** A table's sort direction. */
export const SortDirection = z.enum(['asc', 'desc']);
export type SortDirection = z.output<typeof SortDirection>;

/** The Balances page's sortable columns; the rank stays the place by amount. */
export const BalanceSort = z.enum(['amount', 'name', 'updated']);
export type BalanceSort = z.output<typeof BalanceSort>;

/** The unclaimed table's sortable columns. */
export const UnclaimedSort = z.enum(['name', 'amount', 'imported']);
export type UnclaimedSort = z.output<typeof UnclaimedSort>;

/** Where a column starts when it is chosen without a direction: text A-Z, the rest highest first. */
export const firstDirection = (sort: string): SortDirection => (sort === 'name' ? 'asc' : 'desc');

/** Names the way tables sort them: case-insensitive, "viewer2" before "viewer10". */
export const compareNames = (a: string, b: string): number =>
  a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

/** A row of the Balances page: the rank is the viewer's place in the whole currency. */
export const BalanceRow = z.object({
  rank: z.number().int(),
  user: Viewer,
  amount: Amount,
  updatedAt: time(),
});
export type BalanceRow = z.output<typeof BalanceRow>;

/** An imported balance waiting for its viewer's first chat. */
export const UnclaimedRow = z.object({
  platform: PlatformId,
  login: z.string(),
  displayName: z.string().nullable(),
  amount: Amount,
  since: time(),
});
export type UnclaimedRow = z.output<typeof UnclaimedRow>;

/** One balance in an import file: `id` or `login` on its platform. */
export const ImportEntry = z
  .object({
    platform: PlatformId,
    id: z.string().min(1).optional(),
    login: z.string().trim().min(1).max(60).optional(),
    displayName: z.string().trim().max(60).optional(),
    amount: Amount,
  })
  .refine((entry) => entry.id !== undefined || entry.login !== undefined, {
    message: 'needs an id or a login',
  });
export type ImportEntry = z.output<typeof ImportEntry>;

/** The import and export file (entries are checked one by one). */
export const CurrencyFile = z.object({
  format: z.literal('petalbot-currency'),
  version: z.literal(1),
  currency: z.object({
    name: z.string(),
    singular: z.string(),
    plural: z.string(),
    group: z.string().nullable().optional(),
  }),
  balances: z.array(z.unknown()).max(200_000),
});
export type CurrencyFile = z.output<typeof CurrencyFile>;

/** What an import would do, while names are looked up and after. */
export const ImportPreview = z.discriminatedUnion('phase', [
  z.object({
    phase: z.literal('looking-up'),
    done: z.number().int(),
    total: z.number().int(),
    /** The platform whose names are being looked up (once lookups started). */
    platform: z.string().optional(),
  }),
  z.object({ phase: z.literal('failed'), message: z.string() }),
  z.object({
    phase: z.literal('ready'),
    matched: z.number().int(),
    unclaimed: z.number().int(),
    skipped: z.number().int(),
    invalid: z.number().int(),
    /** The first few invalid entries: `entry 812: ...`. */
    invalidLines: z.array(z.string()).max(5),
  }),
]);
export type ImportPreview = z.output<typeof ImportPreview>;
