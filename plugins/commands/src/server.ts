/**
 * The commands server: matches chat messages against commands, checks their rules, parses the
 * arguments and replies, emits `commands.command` for flows, and keeps the commands. Commands
 * of other plugins (and the built-in `!commands`) run through the same path.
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
  type CoreVariableInfo,
  type RpcMeta,
  type TriggerFields,
  type Viewer,
} from '@petalbot/sdk';
import { chatContract, panelRoleOf, type ChatMessage } from '@petalbot-plugin/chat/contract';
import { streamContract } from '@petalbot-plugin/stream/contract';
import { parseArgs, shortened, subcommandProblem, usageLine, type ArgDeps } from './args.ts';
import { BUILTIN_KEY, createBuiltIn } from './builtin.ts';
import { capBlocked, countUse, forgetOtherShows, showBucket } from './caps.ts';
import {
  commandNameTaken,
  commandNotFound,
  commandRunning,
  commandsContract,
  problemTextUnknown,
  tooManyCommands,
} from './contract.ts';
import { commands, overrides, uses } from './db/schema.ts';
import { Cooldowns, UsageThrottle } from './limits.ts';
import { buildIndex, matchMessage, type Index, type IndexCommand, type Match } from './match.ts';
import {
  CommandName,
  NO_LIMITS,
  entryId,
  entryKey,
  type ArgSpec,
  type CommandView,
  type EntryOverride,
  type Limits,
  type OwnCommand,
  type Overrides,
  type PluginCommandInfo,
  type PluginEntry,
  type Role,
  type RunResult,
} from './model.ts';
import { Registry, type RunInput } from './registry.ts';
import { allows, roleOf, skipsLimits } from './roles.ts';
import {
  own,
  problemTemplate,
  problemValueText,
  BUILTIN_PROBLEMS,
  type Problem,
} from './problems.ts';
import { CommandStore } from './store.ts';
import { DEFAULT_USAGE, argFields, renderTypes, variableIdsOf } from './templates.ts';
import { tokenize } from './tokenize.ts';

const MAX_COMMANDS = 200;
/** How many commands run at once. */
const MAX_PARALLEL = 8;
const ROLES: readonly Role[] = ['everyone', 'subscriber', 'vip', 'mod', 'broadcaster'];

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
/**
 * Without the invisible characters chat clients add (Chatterino and 7TV append U+E0000 to a
 * repeated message so the platform takes it).
 */
const cleaned = (text: string): string =>
  text.replace(/\u{E0000}/gu, '').replace(/[\s\u034F\u200B-\u200D\u2060\uFEFF]+$/u, '');

const firstWord = (text: string): string | undefined => {
  const word = text.split(/\s/)[0];
  return word === '' ? undefined : word;
};
const notFound = (key: string) =>
  fail(commandNotFound, { command: key }, 'This command no longer exists.');

/** A plugin command (or the built-in one) with the user's changes applied. */
interface PluginCommand {
  readonly key: string;
  readonly pluginId: string;
  readonly builtin: boolean;
  /** Its provider is registered; a stopped plugin's command still lists from its last info. */
  readonly running: boolean;
  readonly info: PluginCommandInfo;
  readonly overrides: Overrides | undefined;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly enabled: boolean;
  readonly run: ((input: RunInput) => Promise<RunResult>) | undefined;
}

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
  /** Set for plugin commands. */
  readonly plugin?: {
    readonly command: PluginCommand;
    readonly entry: PluginEntry;
    readonly replies: Readonly<Record<string, string>>;
  };
  /** A plugin command without a root entry, used without a subcommand. */
  readonly subProblem?: { readonly problem: Problem; readonly usage: string };
}

/** Rewrites the templates of an override (variable names <-> ids). */
function overridesWith<O extends Omit<Overrides, 'info'>>(
  value: O,
  rewrite: (template: string) => string,
): O {
  const entries: Record<string, EntryOverride> = {};
  for (const [key, entry] of Object.entries(value.entries)) {
    entries[key] = {
      ...entry,
      ...(entry.usage === undefined ? {} : { usage: rewrite(entry.usage) }),
      ...(entry.replies === undefined
        ? {}
        : {
            replies: Object.fromEntries(
              Object.entries(entry.replies).map(([name, text]) => [name, rewrite(text)]),
            ),
          }),
    };
  }
  return { ...value, entries };
}

export default definePlugin(commandsContract, {
  dependencies: [chatContract, streamContract, coreContract],
  kv: {
    lastShow: z.string(),
    /** The user's argument problem texts, per argument type and problem key. */
    problemTexts: z.record(z.string(), z.record(z.string(), z.string())),
  },
  db: { schema: { commands, overrides, uses } },

  async setup(ctx) {
    const store = new CommandStore(ctx.db);
    const cooldowns = new Cooldowns(Date.now);
    const throttle = new UsageThrottle(Date.now);
    let index: Index = new Map();
    let conflicts: ReadonlyMap<string, string> = new Map();

    const variables = async () => await ctx.call('core.variables');

    // ---- the commands ------------------------------------------------------------------------

    const effective = (
      key: string,
      pluginId: string,
      info: PluginCommandInfo,
      run: PluginCommand['run'],
    ): PluginCommand => {
      const changes = store.overrides(key);
      return {
        key,
        pluginId,
        builtin: key === BUILTIN_KEY,
        running: run !== undefined,
        info,
        overrides: changes,
        name: changes?.name ?? info.name,
        aliases: changes?.aliases ?? info.aliases,
        enabled: changes?.enabled ?? true,
        run,
      };
    };

    /** Running ones in registration order (the built-in first), then stopped ones. */
    const pluginCommands = (): PluginCommand[] => {
      const running = registry
        .commands()
        .map((command) => effective(command.key, command.pluginId, command.info, command.run));
      const keys = new Set(running.map((command) => command.key));
      const stopped = [...store.allOverrides()].flatMap(([key, changes]) =>
        keys.has(key) || changes.info === undefined
          ? []
          : [
              effective(
                key,
                changes.pluginId ?? key.slice(0, key.indexOf(':')),
                changes.info,
                undefined,
              ),
            ],
      );
      return [...running, ...stopped];
    };
    const pluginCommand = (key: string) => pluginCommands().find((c) => c.key === key);

    const rebuild = () => {
      const entries: IndexCommand[] = [
        ...store.list().map(({ command }) => ({
          key: command.id,
          name: command.name,
          aliases: command.aliases,
          subs: [null],
        })),
        ...pluginCommands()
          .filter((command) => command.running)
          .map((command) => ({
            key: command.key,
            name: command.name,
            aliases: command.aliases,
            subs: command.info.entries.map((entry) => entry.sub),
          })),
      ];
      ({ index, conflicts } = buildIndex(entries));
    };

    const reportUses = async () => {
      const report: Record<string, string[]> = {};
      const add = (templates: readonly string[], name: string) => {
        for (const id of new Set(templates.flatMap(variableIdsOf))) {
          (report[id] ??= []).push(`!${name}`);
        }
      };
      for (const { command } of store.list()) {
        add(
          [command.response.kind === 'text' ? command.response.template : '', command.usage ?? ''],
          command.name,
        );
      }
      for (const command of pluginCommands()) {
        const entries = Object.values(command.overrides?.entries ?? {});
        add(
          entries.flatMap((entry) => [entry.usage ?? '', ...Object.values(entry.replies ?? {})]),
          command.name,
        );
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

    /** Every name and alias in use, except those of `exceptKey`. */
    const namesInUse = (exceptKey: string | undefined): Set<string> => {
      const names = new Set<string>();
      for (const { command } of store.list()) {
        if (command.id !== exceptKey)
          for (const name of [command.name, ...command.aliases]) names.add(name);
      }
      for (const command of pluginCommands()) {
        if (command.key !== exceptKey)
          for (const name of [command.name, ...command.aliases]) names.add(name);
      }
      return names;
    };

    /** The names a command holds now (a command keeps them even when another claims them). */
    const heldNames = (key: string | undefined): readonly string[] => {
      if (key === undefined) return [];
      const own = store.get(key);
      if (own !== undefined) return [own.name, ...own.aliases];
      const shipped = pluginCommand(key);
      return shipped === undefined ? [] : [shipped.name, ...shipped.aliases];
    };

    /**
     * The first of `names` that is a duplicate among them, or new to the command and taken by
     * another one.
     */
    const takenName = (names: readonly string[], exceptKey: string | undefined) => {
      const inUse = namesInUse(exceptKey);
      const held = heldNames(exceptKey);
      const seen = new Set<string>();
      for (const name of names) {
        if (seen.has(name) || (inUse.has(name) && !held.includes(name))) return name;
        seen.add(name);
      }
      return undefined;
    };
    const nameTaken = (name: string) =>
      fail(commandNameTaken, { name }, `!${name} already exists.`);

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
    const withNames = (command: OwnCommand, known: readonly CoreVariableInfo[]): OwnCommand => ({
      ...command,
      ...(command.usage === undefined ? {} : { usage: templateWithNames(command.usage, known) }),
      response:
        command.response.kind === 'text'
          ? { kind: 'text', template: templateWithNames(command.response.template, known) }
          : command.response,
    });

    // Every write resolves what it awaits first, then checks names and writes with no await in
    // between: two writes with the same name can't both pass the check.
    const addOwn = async (input: Omit<OwnCommand, 'id'>) => {
      const stored = await withIds(input);
      const taken = takenName([input.name, ...input.aliases], undefined);
      if (taken !== undefined) return { taken } as const;
      if (store.size >= MAX_COMMANDS) return { full: true } as const;
      const created = store.add(stored);
      await changed();
      return { created } as const;
    };

    const newCommand = (name: string, response: OwnCommand['response']) => ({
      name,
      aliases: [],
      enabled: true,
      role: 'everyone' as const,
      args: [],
      limits: NO_LIMITS,
      response,
    });

    // ---- the built-in !commands and the plugin slots -----------------------------------------

    /** The key of a matchable command by name or alias, else undefined. */
    const findCommand = (name: string) => index.get(name)?.key;
    const nameOf = (key: string) => store.get(key)?.name ?? pluginCommand(key)?.name ?? key;

    const builtin = createBuiltIn({
      listFor: (role) => {
        const names: string[] = [];
        for (const { command } of store.list()) {
          if (
            command.enabled &&
            allows(command.role, role) &&
            findCommand(command.name) === command.id
          ) {
            names.push(`!${command.name}`);
          }
        }
        for (const command of pluginCommands()) {
          const usable = command.info.entries.some((entry) =>
            allows(command.overrides?.entries[entryKey(entry.sub)]?.role ?? entry.role, role),
          );
          if (
            command.running &&
            command.enabled &&
            usable &&
            findCommand(command.name) === command.key
          ) {
            names.push(`!${command.name}`);
          }
        }
        return names.sort();
      },
      add: async (name, text) => {
        const parsed = CommandName.safeParse(name);
        if (!parsed.success) return 'badName';
        const result = await addOwn(newCommand(parsed.data, { kind: 'text', template: text }));
        if ('taken' in result) return 'taken';
        return 'full' in result ? 'full' : 'added';
      },
      edit: async (key, text) => {
        if (store.get(key)?.response.kind !== 'text') return 'notText';
        const template = templateWithIds(text, await variables());
        // Read again after the await: a panel edit meanwhile keeps its other changes.
        const command = store.get(key);
        if (command?.response.kind !== 'text') return 'notText';
        store.update({ ...command, response: { kind: 'text', template } });
        await changed();
        return 'edited';
      },
      remove: async (key) => {
        const command = store.get(key);
        if (command?.response.kind !== 'text') return 'notOwn';
        store.remove(key);
        await changed();
        return 'removed';
      },
      find: findCommand,
      nameOf,
      mayChange: (badges) => ctx.permissions.allows(panelRoleOf(badges), 'commands.editCommands'),
    });

    // Created after the built-in, which only reads it when it runs.
    const registry = new Registry(
      {
        commands: ctx.providers('commands.pluginCommand'),
        types: ctx.providers('commands.argumentType'),
      },
      builtin,
    );

    /** Keeps each plugin command's last info, so it still lists while its plugin is stopped. */
    const keepInfo = () => {
      for (const command of registry.commands()) {
        if (command.key === BUILTIN_KEY) continue;
        const current = store.overrides(command.key);
        if (
          current?.pluginId === command.pluginId &&
          JSON.stringify(current.info) === JSON.stringify(command.info)
        ) {
          continue;
        }
        store.saveOverrides(command.key, {
          entries: {},
          ...current,
          info: command.info,
          pluginId: command.pluginId,
        });
      }
    };
    registry.onChange(() => {
      keepInfo();
      void changed();
    });
    keepInfo();
    rebuild();

    const fieldType = (type: string) => registry.type(type)?.valueType;
    const placeholder = (type: string) => registry.type(type)?.placeholder;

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
        forgetOtherShows(ctx.db, current.id);
      }
      return showBucket(current, last);
    };

    /** Whether `show` is still the show uses count toward (no newer one was seen since). */
    const stillCurrent = async (show: string): Promise<boolean> => {
      const last = await ctx.kv.get('lastShow');
      return last === undefined || last === show;
    };

    /** The connection's platform as pages name it ("Twitch"). */
    const platformLabel = async (message: ChatMessage): Promise<string> => {
      try {
        const connections = await ctx.call('chat.connections');
        const found = connections.find((info) => info.id === message.source.connection);
        if (found !== undefined) return found.platformLabel;
      } catch {
        // Named from the id below.
      }
      return capitalized(message.source.platform);
    };

    const argDeps = async (message: ChatMessage): Promise<ArgDeps> => {
      const { timeZone } = await ctx.call('core.instance');
      const viewerProblem = async (key: 'notFound' | 'unreachable', login?: string) => ({
        ok: false as const,
        problem: {
          type: 'viewer',
          key,
          values: {
            platform: await platformLabel(message),
            ...(login === undefined ? {} : { login: shortened(login) }),
          },
        },
      });
      const unreadable = (word: string) => ({
        ok: false as const,
        problem: { type: '', key: 'unreadable', values: { word: shortened(word) } },
      });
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
              ? await viewerProblem('notFound', login)
              : await viewerProblem('unreachable');
          } catch {
            return await viewerProblem('unreachable');
          }
        },
        pluginType: async (type, word) => {
          const parser = registry.type(type);
          if (parser === undefined) return unreadable(word);
          try {
            const { id, login, displayName } = message.user;
            const { platform: platformId, connection } = message.source;
            const parsed = await parser.parse({
              text: word,
              user: { id, login, displayName, platform: platformId, connection },
              connection,
            });
            if (parsed.ok) return parsed;
            return {
              ok: false,
              problem: {
                type,
                key: parsed.problem,
                values: { word: shortened(word), ...parsed.values },
              },
            };
          } catch (error) {
            ctx.log.warn('An argument type failed', { type, error });
            return unreadable(word);
          }
        },
      };
    };

    /** What a matched message runs, if the command is on. */
    const targetOf = (key: string, sub: string | null, argsText: string): Target | undefined => {
      const own = store.get(key);
      if (own !== undefined) {
        if (!own.enabled) return undefined;
        return {
          key,
          entryId: key,
          name: own.name,
          sub: null,
          args: own.args,
          role: own.role,
          limits: own.limits,
          usage: own.usage,
        };
      }
      const command = pluginCommand(key);
      if (!command?.enabled) return undefined;
      const entry = command.info.entries.find((candidate) => candidate.sub === sub);
      if (entry === undefined) {
        // No root entry: anyone allowed to use a subcommand gets told which ones there are.
        const subs = command.info.entries.flatMap((e) => (e.sub === null ? [] : [e.sub]));
        const lowest = ROLES.find((role) =>
          command.info.entries.some((e) =>
            allows(command.overrides?.entries[entryKey(e.sub)]?.role ?? e.role, role),
          ),
        );
        return {
          key,
          entryId: key,
          name: command.name,
          sub: null,
          args: [],
          role: lowest ?? 'broadcaster',
          limits: NO_LIMITS,
          usage: undefined,
          subProblem: subcommandProblem(command.name, subs, firstWord(argsText)),
        };
      }
      const changes = command.overrides?.entries[entryKey(entry.sub)];
      return {
        key,
        entryId: entryId(key, entry.sub),
        name: command.name,
        sub: entry.sub,
        args: entry.args,
        role: changes?.role ?? entry.role,
        limits: changes?.limits ?? entry.limits,
        usage: changes?.usage,
        plugin: { command, entry, replies: changes?.replies ?? {} },
      };
    };

    /** The problem's text: the user's, else the default; undefined when neither renders. */
    const renderProblem = async (problem: Problem): Promise<string | undefined> => {
      const declared = Object.fromEntries(registry.types().map((type) => [type.id, type.problems]));
      const chosen = problemTemplate(problem, declared, (await ctx.kv.get('problemTexts')) ?? {});
      if (!chosen.known) {
        ctx.log.warn('An argument type named a problem it does not declare', {
          type: problem.type,
          problem: problem.key,
        });
      }
      // Problem values are words and numbers (objects as JSON); templates see them as text.
      const values: Record<string, string> = chosen.known
        ? Object.fromEntries(
            Object.entries(problem.values).map(([name, value]) => [name, problemValueText(value)]),
          )
        : { word: typeof problem.values.word === 'string' ? problem.values.word : '' };
      const types = Object.fromEntries(
        Object.keys(values).map((name) => [name, { kind: 'text' as const }]),
      );
      const text = async (template: string) =>
        await render(template, values, renderTypes({}, types));
      return (await text(chosen.template)) ?? (await text(chosen.fallback));
    };

    /**
     * The match each message was given its lane by: a use runs the command it was queued for,
     * even when a rename or alias edit changed what the text matches while it waited.
     */
    const dispatched = new WeakMap<ChatMessage, Match>();

    const handle = async (message: ChatMessage) => {
      if (message.fromBot) return;
      const match = dispatched.get(message) ?? matchMessage(cleaned(message.text), index);
      if (match === undefined) return;
      const target = targetOf(match.key, match.sub, match.argsText);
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
      const base = { user, connection: message.source.connection };
      const fields = argFields(target.args, fieldType);

      const usageReply = async (problem: Problem, usage: string) => {
        if (!free && !throttle.allow(target.key, viewerKey, ctx.settings.get())) return;
        const problemText = await renderProblem(problem);
        if (problemText === undefined) return;
        await reply(
          message,
          await render(
            target.usage ?? DEFAULT_USAGE,
            { ...base, problem: problemText, usage, command: { ...command, args: {} } },
            renderTypes({}, { problem: { kind: 'text' }, usage: { kind: 'text' } }),
          ),
        );
      };
      if (target.subProblem !== undefined) {
        await usageReply(target.subProblem.problem, target.subProblem.usage);
        return;
      }
      const words = tokenize(match.argsText);
      const parsed = words.ok
        ? await parseArgs(target.args, match.argsText, words.words, await argDeps(message))
        : words;
      if (!parsed.ok) {
        await usageReply(
          parsed.problem,
          usageLine(target.name, target.sub, target.args, placeholder),
        );
        return;
      }
      const event = {
        commandId: target.entryId,
        name: match.typed,
        args: parsed.values,
        id: message.id,
        source: message.source,
        user: message.user,
        text: message.text,
      };
      const values = { ...base, command: { ...command, args: parsed.values } };

      if (target.plugin === undefined) {
        if (!free) {
          cooldowns.use(target.entryId, scope, viewerKey, target.limits);
          countUse(ctx.db, show, target.entryId, scope, viewerKey);
        }
        const own = store.get(target.key);
        if (own?.response.kind === 'text') {
          await reply(message, await render(own.response.template, values, renderTypes(fields)));
        }
        ctx.emit('commands.command', event);
        return;
      }

      // A plugin command: the use counts only once the plugin did its work.
      const { entry, replies } = target.plugin;
      const run = pluginCommand(target.key)?.run;
      if (run === undefined) {
        ctx.log.warn('A plugin command is gone; the use was dropped', { command: target.key });
        return;
      }
      let result: RunResult;
      try {
        result = await run({
          sub: target.sub,
          args: parsed.values,
          user,
          message: { id: message.id, text: message.text },
        });
      } catch (error) {
        ctx.log.warn('A plugin command failed; nothing was counted', {
          command: target.key,
          error,
        });
        return;
      }
      // Its plugin stopped meanwhile, but the run finished: its work is done, so the use counts.
      if (pluginCommand(target.key)?.running !== true) {
        ctx.log.warn('A plugin command stopped during its run; its use still counts', {
          command: target.key,
        });
      }
      if (!free) {
        cooldowns.use(target.entryId, scope, viewerKey, target.limits);
        // A use that started in a show that has ended since isn't counted toward the new one.
        if (result.outcome === 'done' && (await stillCurrent(show))) {
          countUse(ctx.db, show, target.entryId, scope, viewerKey);
        }
      }
      // The arguments as the plugin used them (`all` resolved to an amount, say).
      const args = { ...parsed.values };
      for (const [name, value] of Object.entries(result.args ?? {})) {
        if (target.args.some((arg) => arg.name === name)) args[name] = value;
        else
          ctx.log.warn('A plugin command resolved an unknown argument', {
            command: target.key,
            name,
          });
      }
      const used = { ...values, command: { ...command, args } };
      const declared = (key: string) =>
        Object.hasOwn(entry.replies, key) ? entry.replies[key] : undefined;
      const textOf = (key: string) =>
        (Object.hasOwn(replies, key) ? replies[key] : undefined) ?? declared(key)?.template;
      const lists: Record<string, string> = {};
      for (const [name, list] of Object.entries(result.lists ?? {})) {
        const template = declared(list.reply)?.item === true ? textOf(list.reply) : undefined;
        if (template === undefined) {
          ctx.log.warn('A plugin command named a list item text it does not declare', {
            command: target.key,
            reply: list.reply,
          });
          lists[name] = '';
          continue;
        }
        const texts: string[] = [];
        for (const item of list.items) {
          const text = await render(template, { ...item, ...used }, renderTypes(fields));
          if (text !== undefined && text.trim() !== '') texts.push(text);
        }
        lists[name] = texts.join(', ');
      }
      if (result.problem !== undefined) {
        const problem = { ...result.problem, values: result.values ?? {} };
        const types = Object.fromEntries(registry.types().map((type) => [type.id, type.problems]));
        if (!problemTemplate(problem, types, {}).known) {
          ctx.log.warn('A plugin command named an unknown problem text', {
            command: target.key,
            type: problem.type,
            problem: problem.key,
          });
        } else {
          await reply(message, await renderProblem(problem));
        }
      } else if (result.reply !== undefined) {
        const template = declared(result.reply)?.item === true ? undefined : textOf(result.reply);
        if (template === undefined) {
          ctx.log.warn('A plugin command named an unknown reply', {
            command: target.key,
            reply: result.reply,
          });
        } else {
          await reply(
            message,
            await render(template, { ...result.values, ...lists, ...used }, renderTypes(fields)),
          );
        }
      }
      if (result.outcome === 'done') ctx.emit('commands.command', { ...event, args });
    };

    // Commands run side by side; uses of one command stay in order, so its limits stay exact.
    ctx.on(
      'chat.message',
      async (event) => {
        try {
          await handle(event.payload);
        } catch (error) {
          ctx.log.warn('A command failed', { error });
        }
      },
      {
        lanes: {
          of: (event) => {
            const match = matchMessage(cleaned(event.payload.text), index);
            if (match === undefined) return '';
            dispatched.set(event.payload, match);
            return match.key;
          },
          max: MAX_PARALLEL,
        },
      },
    );

    await reportUses();

    // ---- RPCs --------------------------------------------------------------------------------

    const mayWrite = (meta: RpcMeta): boolean => {
      // The core's flow engine (the step "Turn command on/off").
      if (meta.caller === 'core') return true;
      if (meta.caller !== 'client' || meta.client?.kind !== 'panel') return false;
      // The gateway checked already; checked again for callers that skip it.
      return ctx.permissions.allows(meta.client.user.role, 'commands.editCommands');
    };
    const refused = () => fail(notAllowed, {}, "The owner hasn't allowed mods to change commands.");
    /** The problem texts a type declares; undefined for a type nobody declares. */
    const declaredTexts = (type: string) =>
      own(BUILTIN_PROBLEMS, type)?.problems ?? registry.type(type)?.problems;
    const tooMany = () =>
      fail(tooManyCommands, {}, `You have the maximum of ${String(MAX_COMMANDS)} commands.`);

    const views = async (): Promise<CommandView[]> => {
      const known = await variables();
      const own = store.list().map(({ command }) => ({
        key: command.id,
        source: 'own' as const,
        pluginId: null,
        running: true,
        name: command.name,
        aliases: [...command.aliases],
        enabled: command.enabled,
        own: withNames(command, known),
        plugin: null,
        overrides: null,
        conflict: conflicts.get(command.id) ?? null,
      }));
      const shipped = pluginCommands().map((command) => ({
        key: command.key,
        source: command.builtin ? ('builtin' as const) : ('plugin' as const),
        pluginId: command.pluginId,
        running: command.running,
        name: command.name,
        aliases: [...command.aliases],
        enabled: command.enabled,
        own: null,
        plugin: command.info,
        overrides:
          command.overrides === undefined
            ? null
            : overridesWith(command.overrides, (t) => templateWithNames(t, known)),
        conflict: conflicts.get(command.key) ?? null,
      }));
      return [...own, ...shipped];
    };

    const create = async (input: Omit<OwnCommand, 'id'>, meta: RpcMeta) => {
      if (!mayWrite(meta)) return { failure: refused() } as const;
      const result = await addOwn(input);
      if ('taken' in result) return { failure: nameTaken(result.taken) } as const;
      if ('full' in result) return { failure: tooMany() } as const;
      return result;
    };

    return {
      rpc: {
        commands: views,

        entryChoices: () => [
          ...store.list().map(({ command }) => ({ value: command.id, label: `!${command.name}` })),
          ...pluginCommands().flatMap((command) =>
            command.info.entries.map((entry) => ({
              value: entryId(command.key, entry.sub),
              label: entry.sub === null ? `!${command.name}` : `!${command.name} ${entry.sub}`,
            })),
          ),
        ],

        commandList: () => [
          ...store.list().map(({ command }) => ({ value: command.id, label: `!${command.name}` })),
          ...pluginCommands().map((command) => ({ value: command.key, label: `!${command.name}` })),
        ],

        argTypes: () => {
          const types: TriggerFields = {};
          for (const { command } of store.list()) {
            types[command.id] = argFields(command.args, fieldType);
          }
          for (const command of pluginCommands()) {
            for (const entry of command.info.entries) {
              types[entryId(command.key, entry.sub)] = argFields(entry.args, fieldType);
            }
          }
          return types;
        },

        problemTexts: async () => {
          const stored = (await ctx.kv.get('problemTexts')) ?? {};
          const groups = [
            ...Object.entries(BUILTIN_PROBLEMS).map(([type, group]) => ({
              type,
              label: group.label,
              pluginId: null,
              problems: group.problems,
            })),
            ...registry
              .types()
              .map(({ id, label, pluginId, problems }) => ({ type: id, label, pluginId, problems }))
              .sort((a, b) => a.label.localeCompare(b.label)),
          ];
          return groups.map((group) => ({
            ...group,
            problems: Object.fromEntries(
              Object.entries(group.problems).map(([key, text]) => [
                key,
                { ...text, current: stored[group.type]?.[key] ?? text.template },
              ]),
            ),
          }));
        },

        setProblemTexts: async ({ type, texts }, meta) => {
          if (!mayWrite(meta)) return refused();
          const declared = declaredTexts(type);
          if (declared === undefined) {
            return fail(problemTextUnknown, { type, key: '' }, 'No such argument type');
          }
          const kept = Object.fromEntries(
            Object.entries(texts).filter(([key, text]) => {
              const known = own(declared, key);
              return known !== undefined && known.template !== text;
            }),
          );
          await ctx.lock('problemTexts', async () => {
            const others = Object.fromEntries(
              Object.entries((await ctx.kv.get('problemTexts')) ?? {}).filter(
                ([stored]) => stored !== type,
              ),
            );
            await ctx.kv.set(
              'problemTexts',
              Object.keys(kept).length === 0 ? others : { ...others, [type]: kept },
            );
          });
          ctx.emit('commands.changed', {});
          return ok({});
        },

        setProblemText: async ({ type, key, text }, meta) => {
          if (!mayWrite(meta)) return refused();
          const declared = own(declaredTexts(type) ?? {}, key);
          if (declared === undefined) {
            return fail(problemTextUnknown, { type, key }, 'No such argument message');
          }
          await ctx.lock('problemTexts', async () => {
            const stored = (await ctx.kv.get('problemTexts')) ?? {};
            const texts = Object.fromEntries(
              Object.entries(own(stored, type) ?? {}).filter(([stored]) => stored !== key),
            );
            if (text !== null && text !== declared.template) texts[key] = text;
            const others = Object.fromEntries(
              Object.entries(stored).filter(([storedType]) => storedType !== type),
            );
            await ctx.kv.set(
              'problemTexts',
              Object.keys(texts).length === 0 ? others : { ...others, [type]: texts },
            );
          });
          ctx.emit('commands.changed', {});
          return ok({});
        },

        argumentTypes: () =>
          registry.types().map(({ id, label, placeholder: shown }) => ({
            id,
            label,
            placeholder: shown,
          })),

        create: async (input, meta) => {
          const result = await create(input, meta);
          return 'failure' in result ? result.failure : ok({ id: result.created.id });
        },

        update: async (input, meta) => {
          if (!mayWrite(meta)) return refused();
          const stored = await withIds(input);
          if (store.get(input.id) === undefined) return notFound(input.id);
          const taken = takenName([input.name, ...input.aliases], input.id);
          if (taken !== undefined) return nameTaken(taken);
          store.update(stored);
          await changed();
          return ok({});
        },

        remove: async ({ id }, meta) => {
          if (!mayWrite(meta)) return refused();
          if (!store.remove(id)) return notFound(id);
          await changed();
          return ok({});
        },

        updatePlugin: async ({ key, overrides: changes }, meta) => {
          if (!mayWrite(meta)) return refused();
          const known = await variables();
          const command = pluginCommand(key);
          if (command === undefined) return notFound(key);
          const name = changes.name ?? command.info.name;
          const aliases = changes.aliases ?? command.info.aliases;
          const taken = takenName([name, ...aliases], key);
          if (taken !== undefined) return nameTaken(taken);
          // The On switch saves on its own: overrides sent without `enabled` keep the stored one.
          const enabled = changes.enabled ?? command.overrides?.enabled;
          store.saveOverrides(key, {
            ...overridesWith(changes, (t) => templateWithIds(t, known)),
            ...(enabled === undefined ? {} : { enabled }),
            ...(command.overrides?.info === undefined ? {} : { info: command.overrides.info }),
            ...(command.overrides?.pluginId === undefined
              ? {}
              : { pluginId: command.overrides.pluginId }),
          });
          await changed();
          return ok({});
        },

        removePlugin: async ({ key }, meta) => {
          if (!mayWrite(meta)) return refused();
          const command = pluginCommand(key);
          if (command === undefined || command.builtin) return notFound(key);
          if (command.running) {
            return fail(
              commandRunning,
              { command: command.name },
              `!${command.name} is still running: only a stopped plugin's command can be removed.`,
            );
          }
          store.removeOverrides(key);
          await changed();
          return ok({});
        },

        setEnabled: async ({ command: key, enabled }, meta) => {
          if (!mayWrite(meta)) return refused();
          const own = store.get(key);
          if (own !== undefined) {
            store.update({ ...own, enabled });
          } else {
            const command = pluginCommand(key);
            if (command === undefined) return notFound(key);
            store.saveOverrides(key, { entries: {}, ...command.overrides, enabled });
          }
          await changed();
          return ok({});
        },

        createForFlows: async ({ name }, meta) => {
          const parsed = CommandName.safeParse(name.trim().replace(/^!/, ''));
          if (!parsed.success) throw new ValidationError('name', parsed.error.issues);
          const result = await create(newCommand(parsed.data, { kind: 'flows' }), meta);
          return 'failure' in result ? result.failure : ok({ value: result.created.id });
        },
      },
    };
  },
});
