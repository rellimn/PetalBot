/**
 * The commands contract: chat commands (`!discord`, `!so @user`) with arguments, limits and
 * replies, plus the slots other plugins ship their own commands and argument types through.
 *
 * Runs everywhere (the server, the panel and other plugins), so it imports only zod,
 * @petalbot/sdk and other contracts, never server code.
 */
import { z } from 'zod';
import {
  Choices,
  ConnectionId,
  Result,
  Source,
  TriggerFields,
  Viewer,
  choice,
  defineContract,
  defineFailure,
  notAllowed,
} from '@petalbot/sdk';
import { ChatUser } from '@petalbot-plugin/chat/contract';
import {
  ArgumentTypeInfo,
  CommandView,
  OwnCommand,
  Overrides,
  ParseResult,
  PluginCommandInfo,
  ProblemText,
  RunResult,
} from './model.ts';

export const commandNotFound = defineFailure({
  code: 'command-not-found',
  reason: 'not-found',
  details: z.object({ command: z.string() }),
});
export const commandNameTaken = defineFailure({
  code: 'command-name-taken',
  reason: 'custom',
  details: z.object({ name: z.string() }),
});
export const commandRunning = defineFailure({
  code: 'command-running',
  reason: 'custom',
  details: z.object({ command: z.string() }),
});
export const tooManyCommands = defineFailure({
  code: 'too-many-commands',
  reason: 'custom',
  details: z.object({}),
});

export const problemTextUnknown = defineFailure({
  code: 'problem-text-unknown',
  reason: 'not-found',
  details: z.object({ type: z.string(), key: z.string() }),
});

/** A provider key: `<plugin>:<name>`, e.g. `currency:points`. */
const ProviderKey = z.string().regex(/^[a-z][a-z0-9-]*:[a-z0-9_]+$/);

export const commandsContract = defineContract({
  id: 'commands',
  version: '2.5.1',

  permissions: {
    editCommands: {
      label: 'Edit commands',
      description: 'In the panel and with !commands add/edit/remove.',
    },
  },

  settings: z.object({
    usageViewerSeconds: z.number().int().min(0).max(3600).default(30).meta({
      title: 'Usage reply cooldown per viewer',
      unit: 's',
      description: 'How long one viewer waits before the next usage reply to them.',
    }),
    usageCommandSeconds: z.number().int().min(0).max(600).default(5).meta({
      title: 'Usage reply cooldown per command',
      unit: 's',
      description: 'How long a command waits before its next usage reply to anyone.',
    }),
  }),

  events: {
    /**
     * A command passed its rules and was used (for plugin commands: after the plugin did its
     * work). Carries the chat message's own fields, so "Reply in chat" answers it.
     */
    command: {
      schema: z.object({
        commandId: choice('commands.entryChoices', {
          create: 'commands.createForFlows',
          createLabel: 'command',
        }).describe('Command'),
        /** As typed, without `!`. */
        name: z.string().meta({
          title: 'Typed name',
          description: 'The command as typed, without "!": an alias when one was used.',
        }),
        /** Typed per command: see `argTypes`. */
        args: z.record(z.string(), z.unknown()).meta({ title: 'Arguments' }),
        id: z.string().meta({ title: 'Message id' }),
        source: Source,
        user: ChatUser,
        text: z.string(),
      }),
      expose: ['panel'],
      flow: {
        label: 'Command used',
        group: 'chat',
        description: 'Someone used a chat command.',
        filter: ['commandId'],
        fields: {
          by: 'commandId',
          at: 'args',
          rpc: 'commands.argTypes',
          refreshOn: 'commands.changed',
        },
      },
    },
    /** Commands or argument types changed: refetch. */
    changed: { schema: z.object({}), expose: ['panel'] },
  },

  rpc: {
    /** Every command: yours, the built-in one and the ones plugins ship. */
    commands: { kind: 'query', output: z.array(CommandView), expose: { panel: 'mod' } },
    /** Commands and plugin subcommands, as flows filter on them (`!points add`). */
    entryChoices: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    /** Commands only (what can be turned on and off). */
    commandList: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    /** The typed arguments of each entry, for flows. */
    argTypes: { kind: 'query', output: TriggerFields, expose: { panel: 'mod' } },
    /** Argument types plugins ship, for the type dropdown. */
    argumentTypes: {
      kind: 'query',
      output: z.array(z.object({ id: z.string(), label: z.string(), placeholder: z.string() })),
      expose: { panel: 'mod' },
    },
    /** Every argument type's problem texts with the current ones: the parser's first. */
    problemTexts: {
      kind: 'query',
      output: z.array(
        z.object({
          /** `''`: the parser's own problems. */
          type: z.string(),
          label: z.string(),
          /** Null for the parser and the built-in types. */
          pluginId: z.string().nullable(),
          problems: z.record(z.string(), ProblemText.extend({ current: z.string() })),
        }),
      ),
      expose: { panel: 'mod' },
    },
    /**
     * Replaces one type's problem texts; a text equal to its default and keys the type doesn't
     * declare are dropped. Prefer `setProblemText`, which leaves the type's other texts alone.
     */
    setProblemTexts: {
      input: z.object({
        type: z.string(),
        texts: z.record(z.string(), z.string().max(500)),
      }),
      output: Result(z.object({}), [notAllowed, problemTextUnknown]),
      expose: { panel: 'mod', permission: 'editCommands' },
    },
    /** Sets one problem text; `null` or the default text goes back to the default. */
    setProblemText: {
      input: z.object({
        type: z.string(),
        key: z.string(),
        text: z.string().max(500).nullable(),
      }),
      output: Result(z.object({}), [notAllowed, problemTextUnknown]),
      expose: { panel: 'mod', permission: 'editCommands' },
    },
    create: {
      input: OwnCommand.omit({ id: true }),
      output: Result(z.object({ id: z.string() }), [commandNameTaken, tooManyCommands, notAllowed]),
      expose: { panel: 'mod', permission: 'editCommands' },
    },
    update: {
      input: OwnCommand,
      output: Result(z.object({}), [commandNotFound, commandNameTaken, notAllowed]),
      expose: { panel: 'mod', permission: 'editCommands' },
    },
    remove: {
      input: z.object({ id: z.string() }),
      output: Result(z.object({}), [commandNotFound, notAllowed]),
      expose: { panel: 'mod', permission: 'editCommands' },
    },
    /** Changes a plugin command's name, rules and texts (never what it does). */
    updatePlugin: {
      input: z.object({
        key: z.string(),
        overrides: Overrides.omit({ info: true, pluginId: true }),
      }),
      output: Result(z.object({}), [commandNotFound, commandNameTaken, notAllowed]),
      expose: { panel: 'mod', permission: 'editCommands' },
    },
    /**
     * Forgets a stopped plugin's command: its changes and last info go and its names are free.
     * If the plugin runs again, the command comes back with its defaults.
     */
    removePlugin: {
      input: z.object({ key: z.string() }),
      output: Result(z.object({}), [commandNotFound, commandRunning, notAllowed]),
      expose: { panel: 'mod', permission: 'editCommands' },
    },
    setEnabled: {
      input: z.object({
        command: choice('commands.commandList').describe('Command'),
        enabled: z.boolean().describe('On'),
      }),
      output: Result(z.object({}), [commandNotFound, notAllowed]),
      expose: { panel: 'mod', permission: 'editCommands' },
      flow: {
        label: 'Turn command on/off',
        group: 'chat',
        description: 'Turns a chat command on or off.',
      },
    },
    /** "+ New command..." in the flow editor: a command handled by flows. */
    createForFlows: {
      input: z.object({ name: z.string() }),
      output: Result(z.object({ value: z.string() }), [
        commandNameTaken,
        tooManyCommands,
        notAllowed,
      ]),
      expose: { panel: 'mod', permission: 'editCommands' },
    },
  },

  providers: {
    /**
     * A command another plugin ships, keyed `<plugin>:<name>`. `info` describes it; `run` does
     * the work and names the reply text to send. The user may rename it and change its rules
     * and texts, not what it does.
     */
    pluginCommand: {
      key: ProviderKey,
      info: PluginCommandInfo,
      methods: {
        run: {
          input: z.object({
            sub: z.string().nullable(),
            args: z.record(z.string(), z.unknown()),
            user: Viewer.extend({ badges: ChatUser.shape.badges }),
            message: z.object({ id: z.string(), text: z.string() }),
          }),
          output: RunResult,
          timeoutMs: 10_000,
        },
      },
    },
    /** An argument type another plugin ships, keyed `<plugin>:<type>`. */
    argumentType: {
      key: ProviderKey,
      info: ArgumentTypeInfo,
      methods: {
        parse: {
          input: z.object({ text: z.string(), user: Viewer, connection: ConnectionId }),
          output: ParseResult,
        },
      },
    },
  },
});
