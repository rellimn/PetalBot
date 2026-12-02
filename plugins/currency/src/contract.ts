/**
 * The currency contract: several currencies (points, petals, joke currencies), balances per
 * viewer, the steps flows and other plugins change them with, and chat commands.
 *
 * Runs everywhere (the server, the panel and other plugins), so it imports only zod,
 * @petalbot/sdk and other contracts, never server code.
 */
import { z } from 'zod';
import {
  Actor,
  Choices,
  PlatformId,
  Result,
  Viewer,
  choice,
  defineContract,
  defineFailure,
  notAllowed,
} from '@petalbot/sdk';
import {
  Amount,
  BalanceRow,
  BalanceSort,
  Currency,
  CurrencyInput,
  CurrencySettings,
  HistoryEntry,
  HistoryKind,
  ImportPreview,
  MAX_AMOUNT,
  SortDirection,
  TopEntry,
  UnclaimedRow,
  UnclaimedSort,
} from './model.ts';

export const currencyNotFound = defineFailure({
  code: 'currency-not-found',
  reason: 'not-found',
  details: z.object({ currency: z.string() }),
});
export const currencyArchived = defineFailure({
  code: 'currency-archived',
  reason: 'custom',
  details: z.object({ currency: z.string() }),
});
export const currencyNameTaken = defineFailure({
  code: 'currency-name-taken',
  reason: 'custom',
  details: z.object({ name: z.string() }),
});
export const currencyIsDefault = defineFailure({
  code: 'currency-is-default',
  reason: 'custom',
  details: z.object({ currency: z.string() }),
});
export const currencyNotArchived = defineFailure({
  code: 'currency-not-archived',
  reason: 'custom',
  details: z.object({ currency: z.string() }),
});

export const tooLarge = defineFailure({
  code: 'too-large',
  reason: 'custom',
  details: z.object({ max: z.number() }),
});
export const notEnough = defineFailure({
  code: 'not-enough',
  reason: 'custom',
  details: z.object({ balance: z.number(), needed: z.number() }),
});
/** Set to with an expected balance that no longer holds: nothing changed. */
export const balanceChanged = defineFailure({
  code: 'balance-changed',
  reason: 'custom',
  details: z.object({ balance: z.number() }),
});
export const sameViewer = defineFailure({
  code: 'same-viewer',
  reason: 'custom',
  details: z.object({}),
});

export const defaultRequired = defineFailure({
  code: 'default-required',
  reason: 'custom',
  details: z.object({}),
});
export const unclaimedNotFound = defineFailure({
  code: 'unclaimed-not-found',
  reason: 'not-found',
  details: z.object({ platform: z.string(), login: z.string() }),
});

/** An unclaimed login belongs to one platform; the chosen viewer is on another. */
export const platformMismatch = defineFailure({
  code: 'platform-mismatch',
  reason: 'custom',
  details: z.object({ platform: z.string() }),
});

export const importExpired = defineFailure({
  code: 'import-expired',
  reason: 'not-found',
  details: z.object({}),
});

const Id = z.object({ id: z.string() });

const CurrencyRef = choice('currency.currencyChoices').describe('Currency');
/** Values read the default currency when none is chosen. */
const DefaultRef = choice('currency.currencyChoices')
  .optional()
  .meta({ title: 'Currency', description: 'Empty uses the default currency.' });
const Step = {
  currency: CurrencyRef,
  reason: z.string().trim().max(200).optional().describe('Reason'),
};
const StepAmount = z.number().int().min(1).max(MAX_AMOUNT).describe('Amount');
const BalanceResult = Result(z.object({ balance: Amount }), [
  currencyNotFound,
  currencyArchived,
  tooLarge,
]);

export const currencyContract = defineContract({
  id: 'currency',
  // Must equal the package.json version. A breaking change to this contract is a major bump.
  version: '1.5.0',

  permissions: {
    createCurrencies: {
      label: 'Create currencies',
      description: 'New currencies; mod-created ones let mods adjust balances.',
    },
    editCurrencies: {
      label: 'Edit and delete currencies',
      description:
        'Change, archive and delete currencies; adjust any balance. Deleting removes every balance and its history.',
      dangerous: true,
    },
    transfer: {
      label: 'Import and export',
      description:
        'Import balances into a currency (add or replace) and export them. Replacing overwrites every balance.',
      dangerous: true,
    },
  },

  events: {
    /** Currencies or the currency settings changed: refetch. */
    changed: { schema: z.object({}), expose: ['panel'] },
    /** A balance changed (sent after the change is stored). Transfers send one per side. */
    balanceChanged: {
      schema: z.object({
        currency: CurrencyRef,
        user: Viewer,
        before: Amount,
        after: Amount,
        delta: z.number().int(),
        kind: HistoryKind,
        actor: Actor,
      }),
      expose: ['panel'],
      flow: {
        label: 'Balance changed',
        group: 'viewers',
        description: "A viewer's balance of a currency (points) changed.",
        filter: ['currency'],
      },
    },
  },

  rpc: {
    /** Every currency: the others by group and name, archived ones last. */
    currencies: { kind: 'query', output: z.array(Currency), expose: { panel: 'mod' } },
    /** The currencies that aren't archived, for pickers and flows. */
    currencyChoices: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    settings: { kind: 'query', output: CurrencySettings, expose: { panel: 'mod' } },
    create: {
      input: CurrencyInput,
      output: Result(z.object({ id: z.string() }), [currencyNameTaken, notAllowed]),
      expose: { panel: 'mod', permission: 'createCurrencies' },
    },
    update: {
      input: CurrencyInput.extend(Id.shape),
      output: Result(z.object({}), [currencyNotFound, currencyNameTaken, notAllowed]),
      expose: { panel: 'mod', permission: 'editCurrencies' },
    },
    /** Hides a currency from chat, pickers and earning; balances and history stay. */
    archive: {
      input: Id,
      output: Result(z.object({}), [currencyNotFound, currencyIsDefault, notAllowed]),
      expose: { panel: 'mod', permission: 'editCurrencies' },
    },
    restore: {
      input: Id,
      output: Result(z.object({}), [currencyNotFound, notAllowed]),
      expose: { panel: 'mod', permission: 'editCurrencies' },
    },
    /** Deletes an archived currency with its balances and history. */
    remove: {
      input: Id,
      output: Result(z.object({}), [currencyNotFound, currencyNotArchived, notAllowed]),
      expose: { panel: 'mod', permission: 'editCurrencies' },
    },
    // ---- balances: steps for flows and other plugins (not callable from browsers) ----
    add: {
      input: z.object({ ...Step, viewer: Viewer.describe('Viewer'), amount: StepAmount }),
      output: BalanceResult,
      flow: {
        label: 'Add to balance',
        group: 'viewers',
        description: "Adds points of a currency to a viewer's balance.",
      },
    },
    spend: {
      input: z.object({ ...Step, viewer: Viewer.describe('Viewer'), amount: StepAmount }),
      output: Result(z.object({ balance: Amount }), [
        currencyNotFound,
        currencyArchived,
        tooLarge,
        notEnough,
      ]),
      flow: {
        label: 'Spend from balance',
        group: 'viewers',
        description: "Takes points from a viewer's balance; fails when they don't have enough.",
      },
    },
    set: {
      input: z.object({
        ...Step,
        viewer: Viewer.describe('Viewer'),
        amount: Amount.describe('Amount'),
      }),
      output: BalanceResult,
      flow: {
        label: 'Set balance',
        group: 'viewers',
        description: "Sets a viewer's balance of a currency to an amount.",
      },
    },
    transfer: {
      input: z.object({
        ...Step,
        from: Viewer.describe('From'),
        to: Viewer.describe('To'),
        amount: StepAmount,
      }),
      output: Result(z.object({ from: Amount, to: Amount }), [
        currencyNotFound,
        currencyArchived,
        tooLarge,
        notEnough,
        sameViewer,
      ]),
      flow: {
        label: 'Transfer balance',
        group: 'viewers',
        description: 'Moves points of a currency from one viewer to another.',
      },
    },
    /**
     * A panel user's change: needs adjust rights for the currency. Remove stops at 0. Set to with
     * `expected` changes nothing when the balance moved meanwhile (`balance-changed`).
     */
    adjust: {
      input: z
        .object({
          currency: z.string(),
          viewer: Viewer,
          mode: z.enum(['add', 'remove', 'set']),
          amount: Amount,
          reason: z.string().trim().max(200).optional(),
          /** Set to only: the balance the change was made from; refused when it moved. */
          expected: Amount.optional(),
        })
        .refine((input) => input.mode === 'set' || input.amount >= 1, {
          message: 'Add and remove need at least 1',
          path: ['amount'],
        })
        .refine((input) => input.mode === 'set' || input.expected === undefined, {
          message: 'Only Set to takes an expected balance',
          path: ['expected'],
        }),
      output: Result(z.object({ balance: Amount }), [
        currencyNotFound,
        currencyArchived,
        tooLarge,
        balanceChanged,
        notAllowed,
      ]),
      expose: { panel: 'mod' },
    },
    /** A viewer's balance (0 when they have none); archived currencies too. */
    balance: {
      kind: 'query',
      input: z.object({ currency: DefaultRef, viewer: Viewer.describe('Viewer') }),
      output: Result(z.object({ balance: Amount }), [currencyNotFound]),
      expose: { panel: 'mod' },
      flow: {
        label: 'Balance',
        group: 'viewers',
        description: "A viewer's balance of a currency (points).",
      },
    },
    /** The viewers with the most, highest first. */
    top: {
      kind: 'query',
      input: z.object({
        currency: DefaultRef,
        limit: z.number().int().min(1).max(100).default(10).describe('How many'),
      }),
      output: Result(z.object({ entries: z.array(TopEntry) }), [currencyNotFound]),
      expose: { panel: 'mod' },
      flow: {
        label: 'Top list',
        group: 'viewers',
        description: 'The viewers with the highest balances of a currency.',
      },
    },
    /** A viewer's history in one currency, newest first; `before` pages to older entries. */
    history: {
      kind: 'query',
      input: z.object({
        currency: z.string(),
        viewer: z.object({ platform: PlatformId, id: z.string() }),
        before: z.number().int().optional(),
        limit: z.number().int().min(1).max(100).default(25),
      }),
      output: z.object({ entries: z.array(HistoryEntry), more: z.boolean() }),
      expose: { panel: 'mod' },
    },

    /**
     * The Balances page: ranks in the whole currency (by amount), also while filtered or sorted by
     * another column. `sort` defaults to the amount; `dir` to the column's first direction (name
     * A-Z, amount and last change highest/newest first).
     */
    balances: {
      kind: 'query',
      input: z.object({
        currency: z.string(),
        search: z.string().trim().max(60).optional(),
        limit: z.number().int().min(1).max(500).default(50),
        sort: BalanceSort.optional(),
        dir: SortDirection.optional(),
      }),
      output: Result(
        z.object({
          entries: z.array(BalanceRow),
          holders: z.number().int(),
          total: z.number(),
          more: z.boolean(),
        }),
        [currencyNotFound],
      ),
      expose: { panel: 'mod' },
    },
    /** The other currencies a viewer holds (not archived, above 0), by name. */
    viewerCurrencies: {
      kind: 'query',
      input: z.object({ viewer: z.object({ platform: PlatformId, id: z.string() }) }),
      output: z.array(z.object({ currency: z.string(), name: z.string(), amount: Amount })),
      expose: { panel: 'mod' },
    },
    /**
     * Imported balances waiting for their viewer; `count` is the whole currency's, `matches` the
     * search's. `sort` defaults to the amount; `dir` to the column's first direction.
     */
    unclaimed: {
      kind: 'query',
      input: z.object({
        currency: z.string(),
        search: z.string().trim().max(60).optional(),
        limit: z.number().int().min(1).max(500).default(50),
        sort: UnclaimedSort.optional(),
        dir: SortDirection.optional(),
      }),
      output: Result(
        z.object({
          entries: z.array(UnclaimedRow),
          count: z.number().int(),
          matches: z.number().int(),
          more: z.boolean(),
        }),
        [currencyNotFound],
      ),
      expose: { panel: 'mod' },
    },
    /** Gives an unclaimed balance to a viewer (needs adjust rights). */
    assignUnclaimed: {
      input: z.object({
        currency: z.string(),
        platform: PlatformId,
        login: z.string(),
        viewer: Viewer,
      }),
      output: Result(z.object({ balance: Amount }), [
        currencyNotFound,
        currencyArchived,
        unclaimedNotFound,
        platformMismatch,
        tooLarge,
        notAllowed,
      ]),
      expose: { panel: 'mod' },
    },
    /** Deletes an unclaimed balance (needs adjust rights). */
    removeUnclaimed: {
      input: z.object({ currency: z.string(), platform: PlatformId, login: z.string() }),
      output: Result(z.object({}), [currencyNotFound, unclaimedNotFound, notAllowed]),
      expose: { panel: 'mod' },
    },

    /**
     * An import's preview (started by uploading the file to `POST /api/p/currency/import/<id>`):
     * looking up names, failed, or ready with its counts; `skipBelow` leaves smaller ones out.
     */
    importPreview: {
      kind: 'query',
      input: z.object({ id: z.string(), skipBelow: z.number().int().min(0).optional() }),
      output: Result(z.object({ preview: ImportPreview }), [importExpired]),
      expose: { panel: 'mod', permission: 'transfer' },
    },
    /** Writes a ready preview: add to the balances, or replace them. */
    importApply: {
      input: z.object({
        id: z.string(),
        mode: z.enum(['add', 'replace']),
        skipBelow: z.number().int().min(0).optional(),
      }),
      output: Result(z.object({ imported: z.number().int() }), [
        importExpired,
        currencyNotFound,
        currencyArchived,
        tooLarge,
        notAllowed,
      ]),
      expose: { panel: 'mod', permission: 'transfer' },
    },

    updateSettings: {
      input: CurrencySettings.partial(),
      output: Result(z.object({}), [
        currencyNotFound,
        currencyArchived,
        defaultRequired,
        notAllowed,
      ]),
      expose: { panel: 'mod', permission: 'editCurrencies' },
    },
  },
});
