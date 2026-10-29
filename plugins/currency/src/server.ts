/**
 * The currency server side: currencies, balances, history, earning and chat commands.
 *
 * Runs in Node inside the PetalBot core. Database work lives in synchronous modules
 * (currencies.ts), so every check and write of one call runs in one transaction; events go out
 * after the write.
 */
import { coreContract, definePlugin, fail, notAllowed, ok, type RpcMeta } from '@petalbot/sdk';
import { chatContract } from '@petalbot-plugin/chat/contract';
import { commandsContract } from '@petalbot-plugin/commands/contract';
import { streamContract } from '@petalbot-plugin/stream/contract';
import {
  currencyArchived,
  currencyContract,
  currencyIsDefault,
  currencyNameTaken,
  currencyNotArchived,
  currencyNotFound,
} from './contract.ts';
import {
  createCurrency,
  deleteCurrency,
  findCurrency,
  listCurrencies,
  setArchived,
  storedCurrencies,
  updateCurrency,
} from './currencies.ts';
import { balances, currencies, history } from './db/schema.ts';
import { CurrencySettings, DEFAULT_SETTINGS } from './model.ts';

export default definePlugin(currencyContract, {
  dependencies: [chatContract, streamContract, commandsContract, coreContract],
  kv: { settings: CurrencySettings.partial() },
  db: { schema: { currencies, balances, history } },

  setup(ctx) {
    const changed = () => {
      ctx.emit('currency.changed', {});
    };

    /** The stored settings with defaults; a missing or archived default falls to the first. */
    const currentSettings = async (): Promise<CurrencySettings> => {
      const kept = (await ctx.kv.get('settings')) ?? {};
      const stored: CurrencySettings = {
        defaultCurrency: kept.defaultCurrency ?? DEFAULT_SETTINGS.defaultCurrency,
        retentionDays: kept.retentionDays ?? DEFAULT_SETTINGS.retentionDays,
        ignoreNames: kept.ignoreNames ?? DEFAULT_SETTINGS.ignoreNames,
      };
      const usable = storedCurrencies(ctx.db).filter((currency) => !currency.archived);
      const keeps = usable.some((currency) => currency.id === stored.defaultCurrency);
      if (keeps) return stored;
      const first = [...usable].sort((a, b) => a.name.localeCompare(b.name))[0];
      return { ...stored, defaultCurrency: first?.id ?? null };
    };

    const roleOf = (meta: RpcMeta) =>
      meta.caller === 'client' && meta.client?.kind === 'panel' ? meta.client.user.role : null;

    /** Panel users need the permission (checked again for callers that skip the gateway). */
    const mayDo = (meta: RpcMeta, permission: 'createCurrencies' | 'editCurrencies'): boolean => {
      if (meta.caller !== 'client') return true;
      const role = roleOf(meta);
      return role !== null && ctx.permissions.allows(role, `currency.${permission}`);
    };
    const refused = () =>
      fail(notAllowed, {}, "The owner hasn't allowed mods to change currencies");
    const notFound = (id: string) =>
      fail(currencyNotFound, { currency: id }, `There is no currency "${id}"`);
    const taken = (name: string) =>
      fail(currencyNameTaken, { name }, `There is a currency called ${name} already`);

    return {
      rpc: {
        currencies: async () => listCurrencies(ctx.db, (await currentSettings()).defaultCurrency),

        currencyChoices: () =>
          storedCurrencies(ctx.db)
            .filter((currency) => !currency.archived)
            .map((currency) => ({ value: currency.id, label: currency.name })),

        settings: currentSettings,

        create: async (input, meta) => {
          if (!mayDo(meta, 'createCurrencies')) return refused();
          // Currencies mods create let mods adjust them, unless the mod may edit currencies.
          const role = roleOf(meta);
          const modMade =
            role === 'mod' && !ctx.permissions.allows(role, 'currency.editCurrencies');
          const first = storedCurrencies(ctx.db).every((currency) => currency.archived);
          const created = createCurrency(
            ctx.db,
            modMade ? { ...input, modsAdjust: true } : input,
            Date.now(),
          );
          if (!created.ok) return taken(created.taken);
          if (first)
            await ctx.kv.update('settings', (stored) => ({
              ...stored,
              defaultCurrency: created.id,
            }));
          changed();
          return ok({ id: created.id });
        },

        update: ({ id, ...input }, meta) => {
          if (!mayDo(meta, 'editCurrencies')) return refused();
          const updated = updateCurrency(ctx.db, id, input);
          if (!updated.ok) return 'taken' in updated ? taken(updated.taken) : notFound(id);
          changed();
          return ok({});
        },

        archive: async ({ id }, meta) => {
          if (!mayDo(meta, 'editCurrencies')) return refused();
          const currency = findCurrency(ctx.db, id);
          if (currency === undefined) return notFound(id);
          if ((await currentSettings()).defaultCurrency === id) {
            return fail(
              currencyIsDefault,
              { currency: id },
              `${currency.name} is the default currency; make another one the default first`,
            );
          }
          setArchived(ctx.db, id, true, Date.now());
          changed();
          return ok({});
        },

        restore: ({ id }, meta) => {
          if (!mayDo(meta, 'editCurrencies')) return refused();
          if (!setArchived(ctx.db, id, false, Date.now())) return notFound(id);
          changed();
          return ok({});
        },

        remove: ({ id }, meta) => {
          if (!mayDo(meta, 'editCurrencies')) return refused();
          const currency = findCurrency(ctx.db, id);
          if (currency === undefined) return notFound(id);
          if (!currency.archived) {
            return fail(
              currencyNotArchived,
              { currency: id },
              `Archive ${currency.name} before deleting it`,
            );
          }
          deleteCurrency(ctx.db, id);
          changed();
          return ok({});
        },

        updateSettings: async (patch, meta) => {
          if (!mayDo(meta, 'editCurrencies')) return refused();
          const chosen = patch.defaultCurrency;
          if (chosen !== undefined && chosen !== null) {
            const currency = findCurrency(ctx.db, chosen);
            if (currency === undefined) return notFound(chosen);
            if (currency.archived) {
              return fail(
                currencyArchived,
                { currency: chosen },
                `${currency.name} is archived; restore it first`,
              );
            }
          }
          await ctx.kv.update('settings', (stored) => ({ ...stored, ...patch }));
          changed();
          return ok({});
        },
      },
    };
  },
});
