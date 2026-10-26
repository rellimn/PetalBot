/**
 * The commands server: matches chat messages against commands, checks their rules, parses the
 * arguments and replies, emits `commands.command` for flows, and keeps the commands.
 */
import { z } from 'zod';
import { templateWithIds, templateWithNames } from '@petalbot/flows';
import {
  ValidationError,
  coreContract,
  definePlugin,
  fail,
  notAllowed,
  ok,
  type RpcMeta,
  type TriggerFields,
  type Viewer,
} from '@petalbot/sdk';
import { chatContract, type ChatMessage } from '@petalbot-plugin/chat/contract';
import { streamContract } from '@petalbot-plugin/stream/contract';
import { parseArgs, usageLine, type ArgDeps } from './args.ts';
import { capBlocked, countUse, showBucket } from './caps.ts';
import {
  commandNameTaken,
  commandNotFound,
  commandsContract,
  tooManyCommands,
} from './contract.ts';
import { commands, overrides, uses } from './db/schema.ts';
import { Cooldowns, UsageThrottle } from './limits.ts';
import { buildIndex, matchMessage, type Index, type IndexCommand } from './match.ts';
import {
  CommandName,
  type ArgSpec,
  type CommandView,
  type Limits,
  type OwnCommand,
  type Role,
} from './model.ts';
import { allows, roleOf, skipsLimits } from './roles.ts';
import { CommandStore } from './store.ts';
import { DEFAULT_USAGE, argFields, renderTypes, variableIdsOf } from './templates.ts';
import { tokenize } from './tokenize.ts';

const MAX_COMMANDS = 200;

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** What a matched message runs: an own command or a plugin command's entry. */
interface Target {
  /** The command's key: own id or provider key (the usage throttle counts per key). */
  readonly key: string;
  /** What flows filter on and limits count per. */
  readonly entryId: string;
  /** The command's effective name, for usage lines. */
  readonly name: string;
  readonly sub: string | null;
  readonly args: readonly ArgSpec[];
  readonly role: Role;
  readonly limits: Limits;
  readonly usage: string | undefined;
}

export default definePlugin(commandsContract, {
  dependencies: [chatContract, streamContract, coreContract],
  kv: { lastShow: z.string() },
  db: { schema: { commands, overrides, uses } },

  async setup(ctx) {
    const store = new CommandStore(ctx.db);
    const cooldowns = new Cooldowns(Date.now);
    const throttle = new UsageThrottle(Date.now);
    let index: Index = new Map();
    let conflicts: ReadonlyMap<string, string> = new Map();

    const rebuild = () => {
      const entries: IndexCommand[] = store.list().map(({ command }) => ({
        key: command.id,
        name: command.name,
        aliases: command.aliases,
        subs: [null],
      }));
      ({ index, conflicts } = buildIndex(entries));
    };
    rebuild();

    const reportUses = async () => {
      const report: Record<string, string[]> = {};
      for (const { command } of store.list()) {
        const templates = [
          command.response.kind === 'text' ? command.response.template : '',
          command.usage ?? '',
        ];
        for (const id of templates.flatMap(variableIdsOf)) {
          (report[id] ??= []).push(`!${command.name}`);
        }
      }
      try {
        await ctx.call('core.reportVariableUses', { uses: report });
      } catch (error) {
        ctx.log.warn('Could not report variable uses', { error });
      }
    };

    /** After every change: rebuild, tell the core and the panel. */
    const changed = async () => {
      rebuild();
      ctx.emit('commands.changed', {});
      await reportUses();
    };

    const variables = async () => await ctx.call('core.variables');

    /** Every name and alias in use, except those of `exceptKey`. */
    const namesInUse = (exceptKey: string | undefined): Map<string, string> => {
      const names = new Map<string, string>();
      for (const { command } of store.list()) {
        if (command.id === exceptKey) continue;
        for (const name of [command.name, ...command.aliases]) names.set(name, command.name);
      }
      return names;
    };

    /** The first of `names` that is taken by another command, or a duplicate among them. */
    const takenName = (names: readonly string[], exceptKey: string | undefined) => {
      const inUse = namesInUse(exceptKey);
      const seen = new Set<string>();
      for (const name of names) {
        if (inUse.has(name) || seen.has(name)) return name;
        seen.add(name);
      }
      return undefined;
    };
    const nameTaken = (name: string) =>
      fail(commandNameTaken, { name }, `!${name} already exists.`);

    const mayWrite = async (meta: RpcMeta): Promise<boolean> => {
      // The core's flow engine (the step "Turn command on/off").
      if (meta.caller === 'core') return true;
      if (meta.caller !== 'client' || meta.client?.kind !== 'panel') return false;
      if (meta.client.user.role === 'owner') return true;
      return (await ctx.call('core.permissions')).modsMayEdit;
    };
    const refused = () => fail(notAllowed, {}, "The owner hasn't allowed mods to change commands");

    /** Templates are stored with variable ids, so renaming a variable breaks nothing. */
    const withIds = async <C extends Omit<OwnCommand, 'id'>>(command: C): Promise<C> => {
      const known = await variables();
      return {
        ...command,
        ...(command.usage === undefined ? {} : { usage: templateWithIds(command.usage, known) }),
        response:
          command.response.kind === 'text'
            ? { kind: 'text', template: templateWithIds(command.response.template, known) }
            : command.response,
      };
    };
    const withNames = (
      command: OwnCommand,
      known: Awaited<ReturnType<typeof variables>>,
    ): OwnCommand => ({
      ...command,
      ...(command.usage === undefined ? {} : { usage: templateWithNames(command.usage, known) }),
      response:
        command.response.kind === 'text'
          ? { kind: 'text', template: templateWithNames(command.response.template, known) }
          : command.response,
    });

    const pluginFieldType = () => undefined;

    // ---- chat --------------------------------------------------------------------------------

    const viewerOf = (
      message: ChatMessage,
    ): Viewer & { badges: ChatMessage['user']['badges'] } => ({
      ...message.user,
      platform: message.source.platform,
      connection: message.source.connection,
    });

    const render = async (
      template: string,
      values: Record<string, unknown>,
      types: Record<string, unknown>,
    ): Promise<string | undefined> => {
      const rendered = await ctx.call('core.render', { template, values, types });
      if (!rendered.ok) {
        ctx.log.warn('A command reply failed to render', {
          error: rendered.message ?? rendered.error.code,
        });
        return undefined;
      }
      return rendered.text;
    };

    const reply = async (message: ChatMessage, text: string | undefined) => {
      if (text === undefined || text.trim() === '') return;
      try {
        const sent = await ctx.call('chat.reply', {
          to: { id: message.id, source: message.source, user: message.user },
          text,
        });
        if (!sent.ok) {
          ctx.log.warn('A command reply was not sent', { error: sent.message ?? sent.error.code });
        }
      } catch (error) {
        ctx.log.warn('A command reply was not sent', { error });
      }
    };

    /** The show uses count toward. */
    const currentShow = async (): Promise<string> => {
      let current: { id: string } | null | 'unavailable';
      try {
        current = await ctx.call('stream.show');
      } catch {
        current = 'unavailable';
      }
      const last = await ctx.kv.get('lastShow');
      if (current !== null && current !== 'unavailable' && current.id !== last) {
        await ctx.kv.set('lastShow', current.id);
      }
      return showBucket(current, last);
    };

    const argDeps = async (message: ChatMessage): Promise<ArgDeps> => {
      const { timeZone } = await ctx.call('core.instance');
      const platform = capitalized(message.source.platform);
      return {
        timeZone,
        now: Date.now(),
        findViewer: async (name) => {
          const login = name.replace(/^@/, '');
          try {
            const found = await ctx.call('chat.findViewer', {
              connection: message.source.connection,
              name: login,
            });
            if (found.ok) {
              const {
                id,
                login: foundLogin,
                displayName,
                platform: platformId,
                connection,
              } = found;
              return {
                ok: true,
                viewer: { id, login: foundLogin, displayName, platform: platformId, connection },
              };
            }
            return found.error.code === 'viewer-not-found'
              ? { ok: false, problem: `I can't find @${login} on ${platform}.` }
              : { ok: false, problem: `I can't look up viewers on ${platform} right now.` };
          } catch {
            return { ok: false, problem: `I can't look up viewers on ${platform} right now.` };
          }
        },
        pluginType: (type) =>
          Promise.resolve({ ok: false, problem: `Unknown argument type ${type}.` }),
      };
    };

    /** The own command a message matched, if it may run at all. */
    const targetOf = (key: string): Target | undefined => {
      const command = store.get(key);
      if (!command?.enabled) return undefined;
      return {
        key,
        entryId: key,
        name: command.name,
        sub: null,
        args: command.args,
        role: command.role,
        limits: command.limits,
        usage: command.usage,
      };
    };

    const handle = async (message: ChatMessage) => {
      if (message.fromBot) return;
      const match = matchMessage(message.text, index);
      if (match === undefined) return;
      const target = targetOf(match.key);
      if (target === undefined) return;
      const { badges } = message.user;
      if (!allows(target.role, roleOf(badges))) return;
      const free = skipsLimits(badges);
      const scope = target.limits.countAcross === 'each' ? message.source.connection : 'all';
      const viewerKey = `${message.source.platform}:${message.user.id}`;
      let show = '';
      if (!free) {
        if (cooldowns.blocked(target.entryId, scope, viewerKey, target.limits)) return;
        show = await currentShow();
        if (capBlocked(ctx.db, show, target.entryId, scope, viewerKey, target.limits)) return;
      }

      const user = viewerOf(message);
      const command = {
        name: match.typed,
        id: message.id,
        source: message.source,
        user: message.user,
        text: message.text,
      };
      const fields = argFields(target.args, pluginFieldType);
      const words = tokenize(match.argsText);
      const parsed = words.ok
        ? await parseArgs(target.args, match.argsText, words.words, await argDeps(message))
        : words;
      if (!parsed.ok) {
        if (!free && !throttle.allow(target.key, viewerKey, ctx.settings.get())) return;
        const usage = usageLine(target.name, target.sub, target.args, () => undefined);
        await reply(
          message,
          await render(
            target.usage ?? DEFAULT_USAGE,
            {
              problem: parsed.problem,
              usage,
              user,
              connection: message.source.connection,
              command: { ...command, args: {} },
            },
            renderTypes({}, { problem: { kind: 'text' }, usage: { kind: 'text' } }),
          ),
        );
        return;
      }

      if (!free) {
        cooldowns.use(target.entryId, scope, viewerKey, target.limits);
        countUse(ctx.db, show, target.entryId, scope, viewerKey);
      }
      const own = store.get(target.key);
      if (own?.response.kind === 'text') {
        await reply(
          message,
          await render(
            own.response.template,
            {
              user,
              connection: message.source.connection,
              command: { ...command, args: parsed.values },
            },
            renderTypes(fields),
          ),
        );
      }
      ctx.emit('commands.command', {
        commandId: target.entryId,
        name: match.typed,
        args: parsed.values,
        id: message.id,
        source: message.source,
        user: message.user,
        text: message.text,
      });
    };

    ctx.on('chat.message', async (event) => {
      try {
        await handle(event.payload);
      } catch (error) {
        ctx.log.warn('A command failed', { error });
      }
    });

    await reportUses();

    // ---- RPCs --------------------------------------------------------------------------------

    const views = async (): Promise<CommandView[]> => {
      const known = await variables();
      return store.list().map(({ command }) => ({
        key: command.id,
        source: 'own' as const,
        pluginId: null,
        running: true,
        name: command.name,
        aliases: command.aliases,
        enabled: command.enabled,
        own: withNames(command, known),
        plugin: null,
        overrides: null,
        conflict: conflicts.get(command.id) ?? null,
      }));
    };

    const createOwn = async (input: Omit<OwnCommand, 'id'>, meta: RpcMeta) => {
      if (!(await mayWrite(meta))) return { failure: refused() } as const;
      const taken = takenName([input.name, ...input.aliases], undefined);
      if (taken !== undefined) return { failure: nameTaken(taken) } as const;
      if (store.size >= MAX_COMMANDS) {
        return {
          failure: fail(
            tooManyCommands,
            {},
            `You have the most commands allowed (${String(MAX_COMMANDS)}).`,
          ),
        } as const;
      }
      const created = store.add(await withIds(input));
      await changed();
      return { created } as const;
    };

    return {
      rpc: {
        commands: views,

        entryChoices: () =>
          store.list().map(({ command }) => ({ value: command.id, label: `!${command.name}` })),

        commandList: () =>
          store.list().map(({ command }) => ({ value: command.id, label: `!${command.name}` })),

        argTypes: () => {
          const types: TriggerFields = {};
          for (const { command } of store.list()) {
            types[command.id] = argFields(command.args, pluginFieldType);
          }
          return types;
        },

        argumentTypes: () => [],

        create: async (input, meta) => {
          const result = await createOwn(input, meta);
          return 'failure' in result ? result.failure : ok({ id: result.created.id });
        },

        update: async (input, meta) => {
          if (!(await mayWrite(meta))) return refused();
          if (store.get(input.id) === undefined) {
            return fail(commandNotFound, { command: input.id }, 'This command no longer exists.');
          }
          const taken = takenName([input.name, ...input.aliases], input.id);
          if (taken !== undefined) return nameTaken(taken);
          store.update(await withIds(input));
          await changed();
          return ok({});
        },

        remove: async ({ id }, meta) => {
          if (!(await mayWrite(meta))) return refused();
          if (!store.remove(id)) {
            return fail(commandNotFound, { command: id }, 'This command no longer exists.');
          }
          await changed();
          return ok({});
        },

        updatePlugin: async ({ key }, meta) => {
          if (!(await mayWrite(meta))) return refused();
          return fail(commandNotFound, { command: key }, 'This command no longer exists.');
        },

        setEnabled: async ({ command: key, enabled }, meta) => {
          if (!(await mayWrite(meta))) return refused();
          const command = store.get(key);
          if (command === undefined) {
            return fail(commandNotFound, { command: key }, 'This command no longer exists.');
          }
          store.update({ ...command, enabled });
          await changed();
          return ok({});
        },

        createForFlows: async ({ name }, meta) => {
          const parsed = CommandName.safeParse(name.trim().replace(/^!/, ''));
          if (!parsed.success) throw new ValidationError('name', parsed.error.issues);
          const result = await createOwn(
            {
              name: parsed.data,
              aliases: [],
              enabled: true,
              role: 'everyone',
              args: [],
              limits: {
                cooldownSeconds: 0,
                viewerCooldownSeconds: 0,
                perShow: 0,
                perViewerPerShow: 0,
                countAcross: 'all',
              },
              response: { kind: 'flows' },
            },
            meta,
          );
          return 'failure' in result ? result.failure : ok({ value: result.created.id });
        },
      },
    };
  },
});
