# commands

Chat commands: `!discord` replies with a text, `!so @user` takes arguments, `!squeak` counts in
a flow. Commands have aliases, an on/off switch, a "who can use it" level, typed arguments,
cooldowns and caps per stream, and a response that is either a text reply or "handled by
flows". Other plugins ship their own commands and argument types.

Depend on it with `"commands": "^1.0.0"` in `petalbot.optionalDependencies` and
`"@petalbot-plugin/commands": "workspace:*"`, and import the contract from
`@petalbot-plugin/commands/contract`.

## Contract

| Member                                                              | What it is                                                                   |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| event `commands.command`                                            | A command was used (flow trigger "Command used")                             |
| event `commands.changed`                                            | Commands or argument types changed                                           |
| `commands.commands()`                                               | Every command (yours, built-in, from plugins) as the Commands page lists it  |
| `commands.create`, `update`, `remove`, `updatePlugin`, `setEnabled` | Changes, for the panel (`setEnabled` is the flow step "Turn command on/off") |
| slot `commands.pluginCommand`                                       | A command another plugin ships                                               |
| slot `commands.argumentType`                                        | An argument type another plugin ships                                        |

## How a command runs

A message counts only when it starts with `!name` or `!alias` (any case) followed by a space or
the end; messages from the bot never do. The checks run in this order:

1. **On** - an off command behaves as if it didn't exist.
2. **Who can use it** - Everyone < Subscribers < VIPs < Mods < Broadcaster, from the chat badges.
3. **Limits** - cooldown, cooldown per viewer, uses per stream, uses per viewer per stream,
   counted over all chats together or each chat separately. The broadcaster and mods skip them.
4. **Arguments** - see below.

The first three fail silently, so spamming a command never makes the bot spam. Wrong arguments
get a usage reply (`Missing <user>. Usage: !so @user`), at most one per viewer per command every
30 s and one per command every 5 s (settings); a usage reply doesn't touch the limits.

Caps count per show (`stream.show`); without a running show, toward the last one. Cooldowns live
in memory.

## Arguments

| Type     | Accepts                                                  | Value   |
| -------- | -------------------------------------------------------- | ------- |
| word     | one word                                                 | text    |
| number   | `5`, `-2`, `1.5` (options: whole numbers only, min, max) | number  |
| choice   | one of fixed words, any case                             | text    |
| viewer   | `@name` or `name`, looked up on the chat's platform      | viewer  |
| time     | `21:30` (the next one), `"2026-10-25 21:30"`, ISO 8601   | time    |
| duration | `90s`, `5m`, `1h30m`                                     | seconds |
| rest     | everything left, as typed (last argument only)           | text    |

`"two words"` is one argument (`\"` is a quote inside quotes). Optional arguments come last and
may have a default, written as a viewer would type it. The editor checks a list as you change it
and Save waits until it fits: unique names, optional ones last, "rest" last, a choice's words, min
not above max, and defaults that parse for their type (viewers and plugin types only as one word;
they are looked up when the command runs). The server refuses the same lists.

A word that doesn't fit gets the command's usage reply, `{problem} Usage: {usage}`. Every
`{problem}` text ("\"abc\" isn't a number.", "I can't find @name on Twitch.", "Missing
<amount>.") is an **argument message** you can change: per argument type, not per command, on
the Commands page under "Argument messages". Each message gets its own values (`{word}`, `{min}`,
`{login}`, `{platform}`, ...).

## Responses and flows

A text response renders like a flow template, with `user`, `command.name`, `command.args.<name>`
and variables (`Deaths so far: {vars.deaths}`), and goes out as a native reply. "Handled by
flows" sends nothing. Either way the flow trigger **Command used** fires, with the arguments
typed per command; the step **Turn command on/off** switches one.

## The built-in !commands

| Usage                                | Who      | What                                  |
| ------------------------------------ | -------- | ------------------------------------- |
| `!commands`                          | Everyone | Lists the commands the viewer may use |
| `!commands add <name> <text...>`     | Mods     | Creates a text command                |
| `!commands edit <command> <text...>` | Mods     | Changes a text command's reply        |
| `!commands remove <command>`         | Mods     | Deletes one of your text commands     |

Like the Commands page, `add`, `edit` and `remove` follow the permission Edit commands (System >
Permissions): chat moderators count as mods, the broadcaster always may. While mods don't have
it, they get "Only the broadcaster can change commands." (a reply text you can change).

## The Commands page

Chat > Commands in the panel lists your commands under "Your commands", `!commands` under
"Built-in", then one group per plugin (greyed while that plugin isn't running). "New command" in the page header
creates one; the "..." menu next to it opens "Argument messages". On a phone the list and the
selected command are separate screens, with "Commands" to go back.

Each command is one form with Save and Discard at the bottom; switching to another command with
unsaved changes asks first. Your own commands have the name, aliases, who can use it, the
arguments with the usage reply, the limits and the response (with "Used by" for the flows that
start from it); the On switch and Delete (in the "..." menu) act at once. Saving changed
arguments that flows use asks first: those flows get problems to fix.

A plugin's command shows its subcommands; their rules, reply texts and usage reply can be
changed. A value that differs from the plugin's default is marked "Changed" with a button that
puts the default back; "Reset all to defaults" in the "..." menu does that for the whole command,
every subcommand included. Both only change the form: Save stores them, Discard undoes them.
Replies for things that went wrong ("Name taken", "Not allowed") and the usage reply sit under
"More options", which starts open when one of them is changed. A stopped plugin's command can be
removed from the "..." menu: its changes are forgotten and its names freed, and it comes back
with its defaults if the plugin runs again. Mods without the permission Edit commands see the
page read-only.

"Argument messages" (in the page header's "..." menu) takes the editor's place and shows every
argument message, one line each, grouped by argument type (plugin types named after their
plugin) with a filter and "Only changed"; changed ones are marked "Changed". Clicking a line opens
it to edit, with Save and Cancel; "Reset to default" by its label puts the default text back into
the box, and Save stores it. Each message is saved on its own, so two people editing different
messages of one type don't overwrite each other. One line is open at a time; switching away from
unsaved changes asks first. The close button (or picking a command) goes back to the commands.

## Commands from other plugins

Plugins ship commands and argument types through the slots `commands.pluginCommand` and
`commands.argumentType`: [docs/plugin-guide.md, Shipping commands](../../docs/plugin-guide.md#shipping-commands).
The user may rename them and change who can use them, their limits and reply texts, never what
they do. An argument type declares its `problems` (key, label, default template, values) and its
`parse` answers `{ ok: false, problem: '<key>', values }`; a key it didn't declare falls back
to "I can't read \"{word}\" right now." with a warning in the log. No chat text is fixed in
code: the user can change every one.

A plugin command's `run` answers `{ outcome, reply?, problem?, values?, args?, lists? }`:

- `args` replaces parsed arguments of the same name with what the command used, in the
  `commands.command` event and in `{command.args}`: `!give robin all` can report `amount: 120`, so
  flows always see a number.
- `lists` builds list values from a reply text marked `item: true` (never sent on its own):
  `lists: { list: { reply: 'place', items: [{ rank: 1, viewer: 'Robin' }, ...] } }` renders each
  item with the user's "One place" text and joins them with `, ` into `{list}`.
- `problem: { type, key }` answers with an argument type's problem text (the user's version) over
  `values` instead of a reply, so one text serves both (`!points <archived currency>` answers with
  the Currency type's "{currency} is archived."). An undeclared problem sends nothing.

Previews on the Commands page use a reply text's `samples` (`{ amount: 120, viewer: 'Kim' }`); an
item text's `items` are example items, rendered and joined as the value `into` (e.g. `list`) of
the other replies' previews.
