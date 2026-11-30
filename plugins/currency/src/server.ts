/**
 * The currency server side: currencies, balances, history, earning and chat commands.
 *
 * Runs in Node inside the PetalBot core. Database work lives in synchronous modules
 * (currencies.ts), so every check and write of one call runs in one transaction; events go out
 * after the write.
 */
import { coreContract, definePlugin, fail, notAllowed, ok, type RpcMeta } from '@petalbot/sdk';
import { chatContract, type ChatMessage } from '@petalbot-plugin/chat/contract';
import { commandsContract } from '@petalbot-plugin/commands/contract';
import { streamContract } from '@petalbot-plugin/stream/contract';
import {
  balanceChanged,
  currencyArchived,
  currencyContract,
  currencyIsDefault,
  currencyNameTaken,
  currencyNotArchived,
  currencyNotFound,
  defaultRequired,
  importExpired,
  notEnough,
  sameViewer,
  platformMismatch,
  tooLarge,
  unclaimedNotFound,
} from './contract.ts';
import {
  createCurrency,
  deleteCurrency,
  findCurrency,
  listCurrencies,
  setArchived,
  storedCurrencies,
  updateCurrency,
  type StoredCurrency,
} from './currencies.ts';
import { balances, currencies, history, unclaimed } from './db/schema.ts';
import {
  add,
  balanceOf,
  balancesOf,
  historyOf,
  payWatching,
  prune,
  remove,
  setBalance,
  spend,
  topOf,
  touchViewer,
  transfer,
  viewerCurrencies,
  type Change,
} from './ledger.ts';
import { assignUnclaimed, claimFor, listUnclaimed, removeUnclaimed } from './unclaimed.ts';
import { createChatCommands } from './chat-commands.ts';
import { Chatters, Earner } from './earning.ts';
import {
  CurrencyFile,
  CurrencySettings,
  DEFAULT_SETTINGS,
  MAX_AMOUNT,
  firstDirection,
} from './model.ts';
import { applyImport, exportFile, exportFileName, ImportPreviews } from './transfer.ts';

const DAY_MS = 86_400_000;

export default definePlugin(currencyContract, {
  dependencies: [chatContract, streamContract, commandsContract, coreContract],
  kv: { settings: CurrencySettings.partial() },
  db: { schema: { currencies, balances, history, unclaimed } },

  async setup(ctx) {
    const changed = () => {
      ctx.emit('currency.changed', {});
    };

    /**
     * The stored settings with defaults; a missing or archived default falls to the first by name
     * (and that repair is stored).
     */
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
      const repaired = first?.id ?? null;
      // Stored, so the default never moves when a currency sorting earlier comes along.
      if (repaired !== stored.defaultCurrency) {
        // Only over what it was computed from: a default chosen meanwhile wins.
        await ctx.kv.update('settings', (current) =>
          (current?.defaultCurrency ?? DEFAULT_SETTINGS.defaultCurrency) === stored.defaultCurrency
            ? { ...current, defaultCurrency: repaired }
            : (current ?? {}),
        );
      }
      return { ...stored, defaultCurrency: repaired };
    };

    const roleOf = (meta: RpcMeta) =>
      meta.caller === 'client' && meta.client?.kind === 'panel' ? meta.client.user.role : null;

    /** Panel users need the permission (checked again for callers that skip the gateway). */
    const mayDo = (
      meta: RpcMeta,
      permission: 'createCurrencies' | 'editCurrencies' | 'transfer',
    ): boolean => {
      if (meta.caller !== 'client') return true;
      const role = roleOf(meta);
      return role !== null && ctx.permissions.allows(role, `currency.${permission}`);
    };
    const refused = () =>
      fail(notAllowed, {}, "The owner hasn't allowed mods to change currencies");
    const notFound = (id: string) =>
      fail(
        currencyNotFound,
        { currency: id },
        id === '' ? 'There are no currencies yet' : `There is no currency "${id}"`,
      );
    const taken = (name: string) =>
      fail(currencyNameTaken, { name }, `There is a currency called ${name} already`);

    /** Announces stored changes; called after the transaction returned. */
    const announce = (changes: readonly Change[]) => {
      for (const change of changes) ctx.emit('currency.balanceChanged', { ...change });
    };

    /** A currency balances may change in, or the failure to answer. */
    const usable = (id: string) => {
      const currency = findCurrency(ctx.db, id);
      if (currency === undefined) return { failure: notFound(id) } as const;
      if (currency.archived) {
        return {
          failure: fail(currencyArchived, { currency: id }, `${currency.name} is archived`),
        } as const;
      }
      return { currency } as const;
    };

    const tooBig = () =>
      fail(tooLarge, { max: MAX_AMOUNT }, 'That would be more than a balance can hold');
    const short = (balance: number, needed: number) =>
      fail(notEnough, { balance, needed }, `Only ${String(balance)} there`);

    /** Owners; mods with Edit and delete currencies; mods when the currency lets them. */
    const mayAdjust = (role: 'owner' | 'mod' | null, currency: StoredCurrency): boolean =>
      ctx.permissions.mayUse(role ?? undefined, {
        modsMayUse: currency.modsAdjust,
        permission: 'currency.editCurrencies',
      });

    const expire = async () => {
      const { retentionDays } = await currentSettings();
      prune(ctx.db, Date.now() - retentionDays * DAY_MS);
    };
    await expire();
    ctx.schedule.cron('0 4 * * *', expire);

    // ---- earn while watching ----

    const chatters = new Chatters();
    const viewerOf = (message: ChatMessage) => ({
      id: message.user.id,
      login: message.user.login,
      displayName: message.user.displayName,
      platform: message.source.platform,
      connection: message.source.connection,
    });
    /** `<currency> <platform>:<login>` already warned about as full. */
    const fullClaims = new Set<string>();
    const claims = { kind: 'plugin', pluginId: ctx.pluginId } as const;
    ctx.on('chat.message', ({ payload }) => {
      chatters.seen(payload, Date.now());
      if (payload.fromBot) return;
      const viewer = viewerOf(payload);
      touchViewer(ctx.db, viewer);
      const claimed = claimFor(ctx.db, viewer, claims, Date.now());
      announce(claimed.changes);
      for (const currency of claimed.full) {
        const key = `${currency} ${viewer.platform}:${viewer.login}`;
        if (fullClaims.has(key)) continue;
        fullClaims.add(key);
        ctx.log.warn('A balance is full; an unclaimed amount stays unclaimed', {
          currency,
          viewer: viewer.login,
        });
      }
    });

    /** Per connection, its bot account's user id. */
    const bots = async () =>
      new Map(
        (await ctx.call('chat.connections')).flatMap((connection) =>
          connection.bot === null ? [] : [[connection.id, connection.bot.id] as const],
        ),
      );

    /** `<show> <currency> <viewer>` already warned about as full. */
    const full = new Set<string>();
    const watching = { kind: 'plugin', pluginId: ctx.pluginId } as const;
    const earner = new Earner({
      show: async () => await ctx.call('stream.show'),
      present: async (connection) => await ctx.call('chat.presentViewers', { connection }),
      bots,
      currencies: () => storedCurrencies(ctx.db),
      ignore: async () => new Set((await currentSettings()).ignoreNames),
      pay: (currency, showId, payments) => {
        const paid = payWatching(
          ctx.db,
          { currency, showId, actor: watching, payments },
          Date.now(),
        );
        announce(paid.changes);
        for (const viewer of paid.skipped) {
          const key = `${showId} ${currency} ${viewer.platform}:${viewer.id}`;
          if (full.has(key)) continue;
          full.add(key);
          ctx.log.warn('A balance is full; that viewer earns nothing more', {
            currency,
            viewer: viewer.login,
          });
        }
      },
      warn: (message, fields) => {
        ctx.log.warn(message, fields);
      },
      now: () => Date.now(),
      chatters,
    });
    // ---- chat commands ----

    const shipped = createChatCommands({
      db: ctx.db,
      defaultCurrency: async () => (await currentSettings()).defaultCurrency,
      findViewer: async (connection, name) => {
        const found = await ctx.call('chat.findViewer', { connection, name });
        if (!found.ok) return null;
        const { id, login, displayName, platform } = found;
        return { id, login, displayName, platform, connection: found.connection };
      },
      botOf: async (connection) => (await bots()).get(connection) ?? null,
      mayAdjust: (role, currency) => mayAdjust(role ?? null, currency),
      announce,
    });
    for (const [key, { info, run }] of Object.entries(shipped.commands)) {
      ctx.provide('commands.pluginCommand', key, { info, methods: { run } });
    }
    for (const [key, { info, parse }] of Object.entries(shipped.types)) {
      ctx.provide('commands.argumentType', key, {
        info,
        methods: { parse: (input) => Promise.resolve(parse(input)) },
      });
    }

    // ---- import and export ----

    const previews = new ImportPreviews({
      connections: async () => await ctx.call('chat.connections'),
      findViewers: async (connection, names) => {
        const answer = await ctx.call('chat.findViewers', { connection, names: [...names] });
        if (answer.ok) return { kind: 'found', viewers: answer.found };
        if (answer.error.code === 'unsupported-capability') return { kind: 'unsupported' };
        return {
          kind: 'failed',
          message: answer.message ?? `Looking up names failed (${answer.error.code})`,
        };
      },
      now: () => Date.now(),
    });
    const problem = (status: number, code: string, message: string) =>
      Response.json({ error: { code, message } }, { status });

    ctx.http.route(
      'POST',
      '/import/:currency',
      async (request, { params }) => {
        const currency = findCurrency(ctx.db, params.currency ?? '');
        if (currency === undefined) return problem(404, 'currency-not-found', 'No such currency');
        if (currency.archived) {
          return problem(409, 'currency-archived', `${currency.name} is archived`);
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return problem(400, 'invalid-file', 'The file is not JSON');
        }
        const file = CurrencyFile.safeParse(body);
        if (!file.success) {
          return problem(400, 'invalid-file', 'Not a petalbot-currency file (version 1)');
        }
        return Response.json({ id: previews.start(currency.id, file.data.balances) });
      },
      { permission: 'transfer', maxBodyBytes: 10 * 1024 * 1024 },
    );

    ctx.http.route(
      'GET',
      '/export/:currency',
      (_request, { params }) => {
        const currency = findCurrency(ctx.db, params.currency ?? '');
        if (currency === undefined) return problem(404, 'currency-not-found', 'No such currency');
        const name = exportFileName(currency.name, Date.now());
        return new Response(JSON.stringify(exportFile(ctx.db, currency), null, 2), {
          headers: {
            'content-type': 'application/json',
            'content-disposition': `attachment; filename="${name}"`,
          },
        });
      },
      { permission: 'transfer' },
    );

    const expired = () => fail(importExpired, {}, 'This preview expired; choose the file again');

    ctx.schedule.every(60_000, async () => {
      try {
        await earner.tick();
      } catch (error) {
        ctx.log.warn('Earning while watching skipped a minute', { error });
      }
    });

    return {
      rpc: {
        currencies: async () => listCurrencies(ctx.db, (await currentSettings()).defaultCurrency),

        // Archived ones are hidden: not offered, but stored flow values keep their label.
        currencyChoices: () =>
          storedCurrencies(ctx.db).map((currency) => ({
            value: currency.id,
            ...(currency.archived
              ? { label: `${currency.name} (archived)`, hidden: true }
              : { label: currency.name }),
          })),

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

        add: ({ currency, viewer, amount, reason }, { actor }) => {
          const found = usable(currency);
          if ('failure' in found) return found.failure;
          const done = add(ctx.db, { currency, actor, reason, viewer, amount }, Date.now());
          if (!done.ok) return tooBig();
          announce(done.changes);
          return ok({ balance: done.balance });
        },

        spend: ({ currency, viewer, amount, reason }, { actor }) => {
          const found = usable(currency);
          if ('failure' in found) return found.failure;
          const done = spend(ctx.db, { currency, actor, reason, viewer, amount }, Date.now());
          if (!done.ok) return short(done.balance, amount);
          announce(done.changes);
          return ok({ balance: done.balance });
        },

        set: ({ currency, viewer, amount, reason }, { actor }) => {
          const found = usable(currency);
          if ('failure' in found) return found.failure;
          const done = setBalance(ctx.db, { currency, actor, reason, viewer, amount }, Date.now());
          announce(done.changes);
          return ok({ balance: done.balance });
        },

        transfer: ({ currency, from, to, amount, reason }, { actor }) => {
          const found = usable(currency);
          if ('failure' in found) return found.failure;
          const done = transfer(ctx.db, { currency, actor, reason, from, to, amount }, Date.now());
          if (!done.ok) {
            if (done.error === 'not-enough') return short(done.balance, amount);
            if (done.error === 'same-viewer') {
              return fail(sameViewer, {}, 'From and to are the same viewer');
            }
            return tooBig();
          }
          announce(done.changes);
          return ok({ from: done.from, to: done.to });
        },

        adjust: ({ currency, viewer, mode, amount, reason, expected }, meta) => {
          const found = usable(currency);
          if ('failure' in found) return found.failure;
          if (meta.caller === 'client' && !mayAdjust(roleOf(meta), found.currency)) {
            return fail(notAllowed, {}, `Mods can't adjust ${found.currency.name} balances`);
          }
          const op = { currency, actor: meta.actor, reason, viewer, amount, keep: true };
          const now = Date.now();
          const done =
            mode === 'add'
              ? add(ctx.db, op, now)
              : mode === 'remove'
                ? remove(ctx.db, op, now)
                : setBalance(ctx.db, { ...op, expected }, now);
          if (!done.ok) {
            if (done.error === 'changed') {
              return fail(
                balanceChanged,
                { balance: done.balance },
                `The balance changed to ${String(done.balance)} meanwhile`,
              );
            }
            return tooBig();
          }
          announce(done.changes);
          return ok({ balance: done.balance });
        },

        balance: async ({ currency, viewer }) => {
          const id = currency ?? (await currentSettings()).defaultCurrency;
          if (id === null || findCurrency(ctx.db, id) === undefined) return notFound(id ?? '');
          return ok({ balance: balanceOf(ctx.db, id, viewer.platform, viewer.id) });
        },

        top: async ({ currency, limit }) => {
          const id = currency ?? (await currentSettings()).defaultCurrency;
          if (id === null || findCurrency(ctx.db, id) === undefined) return notFound(id ?? '');
          return ok({ entries: topOf(ctx.db, id, limit) });
        },

        history: ({ currency, viewer, before, limit }) =>
          historyOf(ctx.db, currency, viewer.platform, viewer.id, before, limit),

        balances: ({ currency, search, limit, sort = 'amount', dir }) => {
          if (findCurrency(ctx.db, currency) === undefined) return notFound(currency);
          return ok(balancesOf(ctx.db, currency, search, limit, sort, dir ?? firstDirection(sort)));
        },

        viewerCurrencies: ({ viewer }) => viewerCurrencies(ctx.db, viewer.platform, viewer.id),

        unclaimed: ({ currency, search, limit, sort = 'amount', dir }) => {
          if (findCurrency(ctx.db, currency) === undefined) return notFound(currency);
          return ok(
            listUnclaimed(ctx.db, currency, search, limit, sort, dir ?? firstDirection(sort)),
          );
        },

        assignUnclaimed: ({ currency, platform, login, viewer }, meta) => {
          const found = usable(currency);
          if ('failure' in found) return found.failure;
          if (meta.caller === 'client' && !mayAdjust(roleOf(meta), found.currency)) {
            return fail(notAllowed, {}, `Mods can't adjust ${found.currency.name} balances`);
          }
          const done = assignUnclaimed(
            ctx.db,
            { currency, platform, login, viewer, actor: meta.actor },
            Date.now(),
          );
          if (!done.ok) {
            if (done.error === 'not-found') {
              return fail(unclaimedNotFound, { platform, login }, `Nothing waits for ${login}`);
            }
            if (done.error === 'platform') {
              return fail(
                platformMismatch,
                { platform },
                `${login} is a ${platform} login; choose a viewer on ${platform}`,
              );
            }
            return tooBig();
          }
          announce(done.changes);
          changed();
          return ok({ balance: done.balance });
        },

        removeUnclaimed: ({ currency, platform, login }, meta) => {
          const found = findCurrency(ctx.db, currency);
          if (found === undefined) return notFound(currency);
          if (meta.caller === 'client' && !mayAdjust(roleOf(meta), found)) {
            return fail(notAllowed, {}, `Mods can't adjust ${found.name} balances`);
          }
          if (!removeUnclaimed(ctx.db, currency, platform, login)) {
            return fail(unclaimedNotFound, { platform, login }, `Nothing waits for ${login}`);
          }
          changed();
          return ok({});
        },

        importPreview: ({ id, skipBelow }) => {
          const preview = previews.get(id, skipBelow);
          return preview === undefined ? expired() : ok({ preview });
        },

        importApply: ({ id, mode, skipBelow }, meta) => {
          if (!mayDo(meta, 'transfer')) {
            return fail(notAllowed, {}, "The owner hasn't allowed mods to import balances");
          }
          const { actor } = meta;
          const currencyId = previews.currencyOf(id);
          const plan = previews.plan(id);
          if (currencyId === undefined || plan === undefined) return expired();
          const found = usable(currencyId);
          if ('failure' in found) return found.failure;
          const done = applyImport(
            ctx.db,
            plan,
            { currency: currencyId, mode, actor, skipBelow },
            Date.now(),
          );
          if (!done.ok) {
            return fail(
              tooLarge,
              { max: MAX_AMOUNT },
              `${done.viewer} would have more than a balance can hold`,
            );
          }
          previews.drop(id);
          changed();
          return ok({ imported: done.imported });
        },

        updateSettings: async (patch, meta) => {
          if (!mayDo(meta, 'editCurrencies')) return refused();
          const usableNow = storedCurrencies(ctx.db).some((currency) => !currency.archived);
          if (patch.defaultCurrency === null && usableNow) {
            return fail(
              defaultRequired,
              {},
              'Choose a default currency; chat commands without one use it',
            );
          }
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
          // A default repaired on read (none stored, or archived) is stored with the change.
          const repaired = (await currentSettings()).defaultCurrency;
          await ctx.kv.update('settings', (stored) => ({
            ...stored,
            defaultCurrency: repaired,
            ...patch,
          }));
          changed();
          return ok({});
        },
      },
    };
  },
});
