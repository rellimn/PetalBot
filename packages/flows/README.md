# @petalbot/flows

What the core's flow engine and the panel's flow editor share. Isomorphic: zod and `@petalbot/sdk` only.
Plugins never import it; they mark contract members instead ([guide](../../docs/plugin-guide.md#13-flow-blocks)).

| File                        | What                                                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `types.ts`                  | The flow type language (`text`, `number`, `yesno`, `viewer`, `connection`, `target`, `list`, `object`, `unsupported`) derived from zod schemas, labels, `assignable`. |
| `catalog.ts`                | `buildCatalog(contracts)`: the triggers, steps and values plugins offer. Served as JSON by `GET /api/flows/catalog`.                                                  |
| `template.ts`, `formats.ts` | The template parser, printer and renderer.                                                                                                                            |
| `schema.ts`                 | Stored flows (schema version 2: a list of `triggers`), variables and the export file; `upgradeFlow` reads older versions.                                             |
| `check.ts`                  | `normalizeFlow`: problems, default bindings, step and variable names -> ids.                                                                                          |
| `references.ts`             | What a flow refers to outside itself, for import and re-binding.                                                                                                      |

The panel's flow editor imports this package directly (it isn't in the plugin import map): it runs
`normalizeFlow` on every edit for problems and default bindings, and uses the template parser to
show values as tokens and step outputs by name.

## Templates

Templates only produce text; inserted values are never parsed again.

| Write                                              | Means                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------ |
| `{user.displayName}`                               | a trigger value, or a field of one                                 |
| `{counter.get.value counter='main'}`               | an inline plugin value (a query) with an argument                  |
| `{stream.isLive connection=raid.from.connection}`  | the same, rebound to another value                                 |
| `{counter.get counter='Deaths'}`                   | a choice argument by its label; stored as the option's value       |
| `{steps.Charge redeemer.newBalance}`               | a step output; typed by name, stored as `steps.#<id>.newBalance`   |
| `{vars.hugs}`                                      | a variable (per viewer: of `user` unless `viewer=` says otherwise) |
| `{reward.input ?? 'nothing'}`                      | a fallback when missing or failing                                 |
| `{t \| duration}`                                  | formats: `duration` (seconds), `number`, `upper`, `lower`          |
| `{hugs \| count 'hug' 'hugs'}`                     | the number with its word (`12 hugs`)                               |
| `{hugs \| count 'hug' 'hugs' 'separated'}`         | the same with separators (`702,433 hugs`)                          |
| `{hugs \| plural 'hug' 'hugs'}`                    | only the word for the count (`hugs`)                               |
| `{stream.since}`, `{t \| date}`, `{t \| relative}` | times: `21:30`; `date`, `datetime`, `relative` (`in 25m`) formats  |
| `{random 1 100}`, `{pick 'a' 'b'}`, `{now}`        | built-in functions                                                 |
| `{{` and `}}`                                      | literal braces                                                     |

A missing value renders its fallback or empty text with a warning; a failing plugin value without
`??` fails the step that uses it.

A choice argument is typed by its label and stored by its value, like step and variable names:
`normalizeFlow` rewrites it when the context has the choice lists (`FlowContext.choices`, filled
for the lists `choiceRpcs(catalog, flows?)` names; with flows, only the lists of values they name) and reports a label that matches no option. Renaming
the option changes nothing stored; editors show the current label.

Formats have types (`FORMAT_TYPES`): `number`, `duration`, `count` and `plural` take a number; `upper` and
`lower` take text or a viewer; `date`, `datetime` and `relative` take a time. Each gives text, so
`{score | number | upper}` fits and `{score | upper}` doesn't; `plural` gives only the word
(`hugs`), `count` the number and the word (`12 hugs`). `chainType(type, formats)` walks a chain and names the first format
that doesn't fit; the checker reports it on the block.

`formatsFor(type)` lists the formats that fit a value's type (what the value picker offers), and
`appendFormat(expr, name, args)` adds one to an expression with its arguments quoted.

## Triggers

A flow has one or more `triggers` (schema version 2; `upgradeFlow` reads version 1 rows, run
records, drafts and export files). A run is started by the first trigger that matches; one event
starts one run per flow.

- **Values.** `rootsOf` merges the triggers' values: a value only some triggers give is optional,
  fields only some give become optional, and kinds that differ make it unusable ("differs between
  triggers"). Each trigger's own root (`message`, `raid`) stays reachable.
- **`trigger`.** Every flow has `trigger.event` (`stream.raid`, or `schedule`, `manual`,
  `variable`) and `trigger.entry` (the trigger's position, from 1).
- **Only when.** Event and variable triggers may carry `onlyWhen`: If-style checks on that
  trigger's own values and variables only (no plugin values, no steps), checked before a run
  exists. A missing value makes a check false; no match means no run. `describeCheck` and
  `firstFailing` say which check a test run's values would fail.
