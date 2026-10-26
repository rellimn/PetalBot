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
