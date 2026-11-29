/**
 * The shapes commands are stored and listed in, shared by the server and the panel.
 *
 * Runs everywhere: imports only zod and @petalbot/sdk.
 */
import { z } from 'zod';
import { TriggerFieldType } from '@petalbot/sdk';

/** Who can use a command: each level includes the ones above it. */
export const Role = z.enum(['everyone', 'subscriber', 'vip', 'mod', 'broadcaster']);
export type Role = z.output<typeof Role>;

/** A command name or alias, stored without `!`. */
export const CommandName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{1,30}$/, 'Use letters, digits and _ (at most 30), without !');

export const BUILTIN_TYPES = [
  'word',
  'number',
  'choice',
  'viewer',
  'time',
  'duration',
  'rest',
] as const;
export type BuiltinType = (typeof BUILTIN_TYPES)[number];
export const isBuiltinType = (type: string): type is BuiltinType =>
  (BUILTIN_TYPES as readonly string[]).includes(type);

export const ArgSpec = z.object({
  name: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]{0,29}$/, 'Start with a lowercase letter; letters and digits only'),
  /** A built-in type or a plugin's `<plugin>:<type>`. */
  type: z.string().min(1),
  required: z.boolean(),
  /** Used when the argument is missing, parsed as if a viewer had typed it. */
  default: z.string().max(200).optional(),
  integer: z.boolean().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  values: z.array(z.string().trim().toLowerCase().min(1).max(30)).min(1).max(20).optional(),
});
export type ArgSpec = z.output<typeof ArgSpec>;

export const Args = z
  .array(ArgSpec)
  .max(10)
  .superRefine((args, ctx) => {
    const names = new Set<string>();
    let optionalSeen = false;
    args.forEach((arg, index) => {
      const problem = (message: string) => {
        ctx.addIssue({ code: 'custom', path: [index], message });
      };
      if (names.has(arg.name)) problem('Argument names must be unique');
      names.add(arg.name);
      if (arg.required && optionalSeen) problem('Optional arguments come last');
      if (!arg.required) optionalSeen = true;
      if (arg.type === 'rest' && index !== args.length - 1) {
        problem('Only the last argument can take the rest');
      }
      if (arg.type === 'choice' && (arg.values === undefined || arg.values.length === 0)) {
        problem('A choice needs its words');
      }
    });
  });

export const Limits = z.object({
  cooldownSeconds: z.number().int().min(0).max(86_400).default(0),
  viewerCooldownSeconds: z.number().int().min(0).max(86_400).default(0),
  perShow: z.number().int().min(0).max(10_000).default(0),
  perViewerPerShow: z.number().int().min(0).max(10_000).default(0),
  /** `all`: every chat together; `each`: per connection. */
  countAcross: z.enum(['all', 'each']).default('all'),
});
export type Limits = z.output<typeof Limits>;
export const NO_LIMITS: Limits = Limits.parse({});

export const CommandResponse = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), template: z.string().max(500) }),
  z.object({ kind: z.literal('flows') }),
]);
export type CommandResponse = z.output<typeof CommandResponse>;

/** A command the user made on the Commands page (or with `!commands add`). */
export const OwnCommand = z.object({
  id: z.string(),
  name: CommandName,
  aliases: z.array(CommandName).max(10).default([]),
  enabled: z.boolean().default(true),
  role: Role.default('everyone'),
  args: Args.default([]),
  limits: Limits.prefault({}),
  /** The usage reply template (`{problem}`, `{usage}`); the default when missing. */
  usage: z.string().max(500).optional(),
  response: CommandResponse,
});
export type OwnCommand = z.output<typeof OwnCommand>;

/** A reply text a plugin command may send, with the values it gets. */
export const ReplyText = z.object({
  label: z.string(),
  template: z.string().max(500),
  values: z.array(z.string()),
  /** For things that went wrong: folded under "More options" on the Commands page. */
  advanced: z.boolean().optional(),
  /** A list item: never sent on its own; rendered once per item into a list value of a reply. */
  item: z.boolean().optional(),
  /** Example values for the Commands page's preview (e.g. `{ amount: 120 }`). */
  samples: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  /** Item texts: example items for the preview, and the value of the other replies they fill. */
  items: z
    .array(z.record(z.string(), z.union([z.string(), z.number()])))
    .min(1)
    .max(5)
    .optional(),
  into: z.string().optional(),
});
export type ReplyText = z.output<typeof ReplyText>;

/** A plugin command's root entry (`sub: null`) or one subcommand. */
export const PluginEntry = z.object({
  sub: CommandName.nullable(),
  args: Args,
  role: Role,
  limits: Limits.prefault({}),
  replies: z.record(z.string(), ReplyText),
});
export type PluginEntry = z.output<typeof PluginEntry>;

/** What a plugin registers its command with (the `info` of `commands.command`). */
export const PluginCommandInfo = z.object({
  label: z.string(),
  name: CommandName,
  aliases: z.array(CommandName).max(10).default([]),
  entries: z.array(PluginEntry).min(1).max(20),
});
export type PluginCommandInfo = z.output<typeof PluginCommandInfo>;

export const EntryOverride = z.object({
  role: Role.optional(),
  limits: Limits.optional(),
  replies: z.record(z.string(), z.string().max(500)).optional(),
  usage: z.string().max(500).optional(),
});
export type EntryOverride = z.output<typeof EntryOverride>;

/** The user's changes to a plugin command. */
export const Overrides = z.object({
  name: CommandName.optional(),
  aliases: z.array(CommandName).max(10).optional(),
  enabled: z.boolean().optional(),
  /** Per entry: the subcommand, or `''` for the root entry. */
  entries: z.record(z.string(), EntryOverride).default({}),
  /** The provider's info as last seen, so a stopped plugin's command still lists. */
  info: PluginCommandInfo.optional(),
  /** The plugin that registered it, as last seen (older rows: the key's prefix). */
  pluginId: z.string().optional(),
});
export type Overrides = z.output<typeof Overrides>;

/** Names a problem text of an argument type, e.g. `notANumber`. */
export const ProblemKey = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]*$/)
  .max(40);

/** What a viewer is told when a word doesn't fit an argument, with the values it gets. */
export const ProblemText = z.object({
  label: z.string(),
  template: z.string().max(500),
  values: z.array(z.string()),
});
export type ProblemText = z.output<typeof ProblemText>;

/** What a plugin registers its argument type with (the `info` of `commands.argumentType`). */
export const ArgumentTypeInfo = z.object({
  label: z.string(),
  /** Shown in usage lines, e.g. `<amount>`. */
  placeholder: z.string().max(30),
  valueType: TriggerFieldType,
  /** Every problem `parse` may name; the user can change their texts. */
  problems: z
    .record(ProblemKey, ProblemText)
    .refine((problems) => Object.keys(problems).length > 0, 'An argument type needs problems'),
});
export type ArgumentTypeInfo = z.output<typeof ArgumentTypeInfo>;

/** A failure names one of the type's `problems`; `values` fill its text. */
export const ParseResult = z.union([
  z.object({ ok: z.literal(true), value: z.unknown() }),
  z.object({
    ok: z.literal(false),
    problem: ProblemKey,
    values: z.record(z.string(), z.unknown()).optional(),
  }),
]);
export type ParseResult = z.output<typeof ParseResult>;

/**
 * What a plugin command's `run` did: `done` (it worked) or `refused` (nothing happened), and the
 * reply text to send with its values.
 */
export const RunResult = z.object({
  outcome: z.enum(['done', 'refused']),
  reply: z.string().optional(),
  /**
   * Answer with an argument type's problem text (the current one, edits included) instead of a
   * reply, over `values`; `reply` is ignored then.
   */
  problem: z.object({ type: z.string(), key: z.string() }).optional(),
  values: z.record(z.string(), z.unknown()).optional(),
  /**
   * The arguments as the command used them (e.g. `all` resolved to an amount): they replace the
   * parsed ones of the same name in the `commands.command` event and in `command.args`.
   */
  args: z.record(z.string(), z.unknown()).optional(),
  /**
   * List values of the reply: each item is rendered with the item reply text `reply` over the
   * item's values, and the texts are joined with `, ` into the value of that name.
   */
  lists: z
    .record(
      z.string(),
      z.object({ reply: z.string(), items: z.array(z.record(z.string(), z.unknown())).max(100) }),
    )
    .optional(),
});
export type RunResult = z.output<typeof RunResult>;

/** One row of the page's list and of `commands.commands`. */
export const CommandView = z.object({
  /** Own: its id; plugin: the provider key; built-in: `commands:commands`. */
  key: z.string(),
  source: z.enum(['own', 'plugin', 'builtin']),
  pluginId: z.string().nullable(),
  running: z.boolean(),
  name: CommandName,
  aliases: z.array(CommandName),
  enabled: z.boolean(),
  own: OwnCommand.nullable(),
  plugin: PluginCommandInfo.nullable(),
  overrides: Overrides.nullable(),
  /** Why it doesn't match, e.g. `!points is taken by !points`. */
  conflict: z.string().nullable(),
});
export type CommandView = z.output<typeof CommandView>;

/** The entry key of an override: the subcommand, or `''` for the root entry. */
export const entryKey = (sub: string | null): string => sub ?? '';

/** The id flows filter on: an own command's id, `<key>` or `<key> <sub>` for plugin commands. */
export const entryId = (key: string, sub: string | null): string =>
  sub === null ? key : `${key} ${sub}`;
