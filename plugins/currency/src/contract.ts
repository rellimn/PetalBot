/**
 * The currency contract: several currencies (points, petals, joke currencies), balances per
 * viewer, the steps flows and other plugins change them with, and chat commands.
 *
 * Runs everywhere (the server, the panel and other plugins), so it imports only zod,
 * @petalbot/sdk and other contracts, never server code.
 */
import { z } from 'zod';
import { Choices, Result, defineContract, defineFailure, notAllowed } from '@petalbot/sdk';
import { Currency, CurrencyInput, CurrencySettings } from './model.ts';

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

const Id = z.object({ id: z.string() });

export const currencyContract = defineContract({
  id: 'currency',
  // Must equal the package.json version. A breaking change to this contract is a major bump.
  version: '1.0.0',

  permissions: {
    createCurrencies: {
      label: 'Create currencies',
      description: 'New currencies; mod-created ones let mods adjust balances.',
    },
    editCurrencies: {
      label: 'Edit and delete currencies',
      description: 'Deleting removes every balance and the history of a currency.',
      dangerous: true,
    },
    transfer: {
      label: 'Import and export',
      description: 'Replacing balances by import overwrites every balance of a currency.',
      dangerous: true,
    },
  },

  events: {
    /** Currencies or the currency settings changed: refetch. */
    changed: { schema: z.object({}), expose: ['panel'] },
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
    updateSettings: {
      input: CurrencySettings.partial(),
      output: Result(z.object({}), [currencyNotFound, currencyArchived, notAllowed]),
      expose: { panel: 'mod', permission: 'editCurrencies' },
    },
  },
});
