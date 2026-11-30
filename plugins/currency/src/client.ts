/**
 * The currency panel client: its own RPCs plus chat's connections (platform markers) and
 * viewer lookup. Created once at module scope (React Compiler).
 */
import { createPluginClient } from '@petalbot/ui-sdk';
import { chatContract } from '@petalbot-plugin/chat/contract';
import { currencyContract } from './contract.ts';

const LIVE_BALANCES = { refreshOn: ['currency.balanceChanged', 'currency.changed'] } as const;

export const api = createPluginClient(currencyContract, {
  dependencies: [chatContract],
  queries: {
    'currency.currencies': { refreshOn: ['currency.changed'] },
    'currency.settings': { refreshOn: ['currency.changed'] },
    // The flow editor's choice lists stay live too (a renamed currency shows at once).
    'currency.currencyChoices': { refreshOn: ['currency.changed'] },
    'currency.balances': LIVE_BALANCES,
    'currency.balance': LIVE_BALANCES,
    'currency.viewerCurrencies': LIVE_BALANCES,
    'currency.history': LIVE_BALANCES,
    'currency.unclaimed': LIVE_BALANCES,
    'chat.connections': { refreshOn: ['chat.connectionsChanged'] },
  },
  mutations: {
    // currency.changed and currency.balanceChanged refresh what they touch.
    'currency.adjust': { invalidates: [] },
    'currency.assignUnclaimed': { invalidates: [] },
    'currency.removeUnclaimed': { invalidates: [] },
    'currency.create': { invalidates: [] },
    'currency.update': { invalidates: [] },
    'currency.archive': { invalidates: [] },
    'currency.restore': { invalidates: [] },
    'currency.remove': { invalidates: [] },
    'currency.updateSettings': { invalidates: [] },
    'currency.importApply': { invalidates: [] },
  },
  failures: {
    'currency-not-found': () => 'This currency no longer exists.',
    'currency-archived': () => 'This currency is archived; restore it first.',
    'currency-name-taken': (failure) => `There is a currency called ${failure.error.name} already.`,
    'currency-is-default': () =>
      "The default currency can't be archived; make another one the default first.",
    'currency-not-archived': () => 'Archive the currency before deleting it.',
    'default-required': () => 'Choose a default currency.',
    'too-large': () => 'That would be more than a balance can hold.',
    'balance-changed': (failure) =>
      `The balance changed to ${String(failure.error.balance)} meanwhile.`,
    'unclaimed-not-found': () => 'This unclaimed balance is gone already.',
    'platform-mismatch': (failure) => `Choose a viewer on ${failure.error.platform}.`,
    'import-expired': () => 'This preview expired; choose the file again.',
  },
});
