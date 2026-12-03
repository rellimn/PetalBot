# Writing a PetalBot plugin

Everything in PetalBot is a plugin: chat, commands, currency, stream variables. A plugin is trusted
TypeScript code that runs inside the core's Node process. It can add server logic (storage, RPCs,
events, timers, HTTP routes), panel pages and dashboard widgets, and OBS overlays. Plugins talk
to each other only through typed **contracts**, so every name and payload autocompletes.

This guide walks through a plugin from start to finish, then lists the rules that bite, a
"when to use what" section, how platforms plug in and a glossary. The API references hold the details:
[docs/api/plugin-api.md](api/plugin-api.md) (contracts, server, build, testing) and
[docs/api/ui-sdk.md](api/ui-sdk.md) (client, components, tokens).

**The example is the scaffold.** `pnpm create-plugin hello --db --overlay display` writes a small
working plugin; sections 3-8 walk through what it generates (excerpts are marked with their
generated path, `plugins/hello/...`). For patterns the scaffold is too small to show, the excerpts
come from real plugins, and [Where to look](#where-to-look) lists them.

## 1. Before you start

A plugin is a folder in `plugins/`. This is what `pnpm create-plugin` writes:

```
plugins/my-plugin/
  package.json          name, version (= contract version), petalbot: { id, apiVersion }
  tsconfig.json         extends @petalbot/tooling/tsconfig/react.json
  vite.config.ts        petalbotPlugin(): builds everything into dist/
  vitest.config.ts      the plugin's test project
  src/contract.ts       the contract                                   runs everywhere
  src/server.ts         definePlugin: storage, RPCs, events            Node (the core)
  src/db/schema.ts      Drizzle table (with --db)                      Node
  drizzle/              generated migrations (with --db)               Node
  src/client.ts         createPluginClient: typed hooks                panel
  src/panel.tsx         definePanel: pages and widgets                 panel
  src/overlays/<n>.tsx  defineOverlay: one OBS overlay each            overlay host
  test/server.test.ts   harness tests
  test/panel.test.tsx   UI tests
```

The build writes `dist/server/server.js`, `dist/panel/`, `dist/overlays/<name>/` and
`dist/build.json`, which tells the core what was built.

Commands (run from the repository root unless noted). In this repository pnpm runs as
`npx -y pnpm@12.10.1 ...`; the guide writes `pnpm ...` for short.

| Command                            | What it does                                                                |
| ---------------------------------- | --------------------------------------------------------------------------- |
| `pnpm create-plugin <id> [flags]`  | Scaffolds, installs and builds a new plugin (section 2).                    |
| `pnpm dev`                         | Core, panel and overlay host with live reload; watches every plugin.        |
| `pnpm build`                       | Builds the panel, the overlay host and every plugin.                        |
| `pnpm test`                        | All tests. `node_modules/.bin/vitest run --project <id>` runs one plugin's. |
| `pnpm check`                       | Typecheck, lint, format check and tests: run it before committing.          |
| `pnpm db:generate --name <change>` | In a plugin folder with `--db`: writes a migration for schema changes.      |

## 2. Create a plugin

```sh
pnpm create-plugin my-plugin                   # KV storage, a page and a widget
pnpm create-plugin my-plugin --db              # a Drizzle table instead of KV
pnpm create-plugin my-plugin --overlay banner  # plus src/overlays/banner.tsx (repeatable)
pnpm create-plugin my-plugin --no-panel        # server only
```

The id must match `^[a-z][a-z0-9-]*$` and must not be `core`, `petalbot`, `client` or an id another plugin
uses. The command writes `plugins/<id>/`, runs `pnpm install`, generates the first migration
(`--db`) and builds the plugin once.

The scaffold is a tiny working plugin with every basic pattern:

- one setting, `step`, with a generated settings form;
- a stored total (KV key `presses`, or the table `<id>_presses` with `--db`);
- a read RPC `status` (`kind: 'query'`) and a write RPC `press` that adds `step` and announces it with the event
  `pressed`;
- a page (the total, with Press in the page header) and a dashboard widget that stay live
  through the client definition;
- with `--overlay`, an overlay that shows the total;
- server tests (including a concurrency test) and a page test.

**The dev loop.** With `pnpm dev` running, a new plugin is picked up within seconds: the dev
script starts its build watcher, the core discovers it and, because this is dev, enables it.
After that, every save rebuilds the plugin and the core reloads it; the panel swaps in the new
bundle without a page reload (UI state resets, see section 10). Try it: change the `Press`
label in `src/panel.tsx`, save, and watch the page.

Adding a new file in `src/overlays/` needs a restart of `pnpm dev`, because a build watcher fixes
its entries when it starts.

### Where to look

The scaffold covers the basics. Real plugins show the rest:

| Pattern                                                        | Where                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A contract shape separate from the table, mapped in one place  | currency: `Currency` in `src/model.ts`, `toStored` in `src/currencies.ts`             |
| An atomic update: read and write in one synchronous transaction | currency: `add` and `spend` in `src/ledger.ts`                                        |
| A check and an insert in one transaction                       | currency: `createCurrency` in `src/currencies.ts`                                     |
| A `ValidationError` on one field                               | commands: `createForFlows` in `src/server.ts`                                         |
| `Result` with declared failures                                | currency: `currencyNotFound` and `BalanceResult` in `src/contract.ts` (and [below](#declaring-exact-failures)) |
| Missing, not an error, for things deleted since                | variables: `core.variableValues` leaves deleted ids out; `src/panel/ValueWidget.tsx`  |
| A widget configured with `choice(...)`                         | variables: `widgets` in `src/contract.ts`                                             |
| Live lists through `refreshOn` and `update`                    | variables: `src/client.ts`; stream: `src/client.ts`                                   |
| Mutations that don't refetch (`invalidates: []`)               | the scaffold's `src/client.ts`; currency: `src/client.ts`                             |
| An overlay client limited to its declaration                   | the scaffold's overlay; variables: `src/overlays/display.tsx`                         |
| A page with a list, a detail and a save scope                  | commands: `src/panel/CommandsPage.tsx`                                                |
| Chat commands from a plugin                                    | currency: `src/chat-commands.ts` (section 13)                                         |
| A platform plugin                                              | twitch (section 12)                                                                   |
| Harness, settings, UI and overlay tests                        | the scaffold's `test/`; currency, commands and variables `test/`                      |

The plugin paths are under `plugins/<plugin>/`.

## 3. The contract

`src/contract.ts` describes everything other code may know about the plugin: its events, RPCs,
hooks, providers, settings, widgets and overlays. The server, the panel, the overlay host and
other plugins all import it, so it may import only `zod` and `@petalbot/sdk`, never server code.

```ts
// plugins/hello/src/contract.ts
export const helloContract = defineContract({
  id: 'hello',
  // Must equal the package.json version. A breaking change to this contract is a major bump.
  version: '0.1.0',

  // The panel generates a form for these. Every field needs a default: a fresh install starts
  // without stored settings.
  settings: z.object({
    step: z.number().int().min(1).max(100).default(1).describe('How much one press adds'),
  }),

  events: {
    // Sent after every press, so every open view updates live.
    pressed: {
      schema: z.object({ presses: z.number().int(), by: z.string() }),
      expose: ['panel', 'overlay'],
    },
  },

  rpc: {
    // A read (kind 'query'): clients get useQuery for it, and src/client.ts keeps it live.
    status: {
      kind: 'query',
      output: z.object({ presses: z.number().int() }),
      expose: { panel: 'mod', overlay: true },
    },
    // A write (no kind: a mutation): adds the step and answers the new total.
    press: { output: z.object({ presses: z.number().int() }), expose: { panel: 'mod' } },
  },

  // Dashboard widgets. src/panel.tsx implements them; users place them on their dashboards.
  widgets: { presses: {} },

  // OBS overlays. Each may only use the events and RPCs it lists; the server enforces it.
  overlays: {
    display: {
      config: z.object({
        label: z.string().max(40).default('Presses').describe('Shown above the total'),
      }),
      events: ['hello.pressed'],
      rpc: ['hello.status'],
    },
  },
});
```

Two things the scaffold doesn't need. An outcome the caller must handle is a declared failure in a
`Result`; a widget that points at one of the plugin's things picks it with `choice()`:

```ts
// plugins/currency/src/contract.ts
export const currencyNotFound = defineFailure({
  code: 'currency-not-found',
  reason: 'not-found',
  details: z.object({ currency: z.string() }),
});
// ...
    balance: {
      kind: 'query',
      input: z.object({ currency: DefaultRef, viewer: Viewer.describe('Viewer') }),
      output: Result(z.object({ balance: Amount }), [currencyNotFound]),
      expose: { panel: 'mod' },
    },

// plugins/variables/src/contract.ts
  widgets: {
    value: {
      config: z.object({
        // The values behind it come from an own query RPC: [{ value: id, label: name }].
        variable: choice('variables.variableOptions').describe('Which variable'),
        // ...
      }),
    },
  },
```

- **Id and version.** The id is the plugin id. The version equals the package version and
  follows semver: adding members or optional fields is minor; removing or renaming anything,
  making a field required or changing a type is major.
- **Qualified names.** Members are always named with their contract: `hello.pressed`,
  `hello.status`. Member names are unique across events, hooks, RPCs and providers.
- **Events** (`schema`, `expose: ['panel', 'overlay']`) are fire-and-forget announcements. Only
  the owner emits them.
- **RPCs** (`kind` optional, `input` optional, `output`,
  `expose: { panel: 'mod' | 'owner', overlay?: true }`) are request and response, validated
  both ways. The server checks the role on every call. `kind: 'query'` marks an RPC that only
  reads and is safe to repeat; clients call it on mount, on focus, on retry and after events.
  Without `kind` an RPC is a mutation: clients only call it when the user acts.
- **Hooks** are an awaited pipeline other plugins tap to change or veto something; **providers**
  are interfaces other plugins implement, keyed by a connection (sections 11 and 12).
- **Settings** are a zod object; the panel generates their form. Every field needs a default.
- **Widgets** list the dashboard widgets, each with an optional per-instance `config`.
- **Overlays** list each overlay's instance `config` and exactly the events and RPCs it may use.
- **`choice('<plugin>.<rpc>')`** is a string field whose valid values an own query RPC lists at
  runtime (`kind: 'query'`, no input, output `Choices`: `[{ value, label }]`). Forms render it
  as a select.
- **`Result(z.object({ ... }), [definitions])`** is an RPC output that is either `{ ok: true, ... }` or
  `{ ok: false, reason, error: { code, ...details }, message? }`, for outcomes the caller must handle.
- **Permissions** (`label`, `description`, `dangerous?`, `group?`) are what owners may allow mods
  to do. Owners always may everything; mods get a normal permission until an owner turns it off,
  a `dangerous` one (say why in its description) only once an owner turns it on (System >
  Permissions). Guard an RPC with `expose: { panel: 'mod', permission: 'editQuotes' }` and a
  route with `{ permission: 'editQuotes' }`: the server refuses mods without it before your code
  runs. Chat commands and per-item switches check `ctx.permissions.allows(role, name)` /
  `mayUse(role, { modsMayUse, permission })`, with `panelRoleOf(badges)` from the chat contract
  as a chatter's role (broadcaster `owner`, moderator `mod`, anyone else none), so one switch
  covers the panel and chat. In the panel, `usePermission(name)` hides what a mod can't do.

Keep the contract's data shapes separate from storage: currency's `Currency` schema is not its
Drizzle table (rows are mapped in one function, `toStored`), so the table can change without
breaking anyone who depends on the contract.

## 4. The server

`src/server.ts` default-exports `definePlugin(contract, { kv?, db?, dependencies?, setup })`.
`setup(ctx)` runs on every start (enable, reload) and returns the RPC implementations; they
become callable once `setup` has finished. TypeScript checks that every RPC is implemented.
Each implementation gets `(input, { caller, client, who, actor, via })`. `actor` is who caused
the call: a panel user, an overlay, a plugin, a chat viewer or a flow; it travels along nested
calls and events, so a plugin that calls you on a user's behalf passes that user on. `who` is its
display label (the user's or viewer's name, `'overlay'`, or a plugin id).

```ts
// plugins/hello/src/server.ts
        // who names the caller: the panel user's name, 'overlay', or a plugin id.
        press: (_input, { who }) => {
          // One synchronous transaction: nothing can run between the insert and the sum, and a
          // failure writes nothing.
          const presses = ctx.db.transaction((tx) => {
            tx.insert(pressLog)
              .values({ amount: ctx.settings.get().step, by: who, pressedAt: new Date() })
              .run();
            return tx.select({ sum }).from(pressLog).get()?.sum ?? 0;
          });
          // Emit after the write: whoever reacts to the event already sees the new total.
          ctx.emit('hello.pressed', { presses, by: who });
          return { presses };
        },
```

The `ctx` you get in `setup`:

| Member                                | Use                                                                                                        |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `ctx.emit(event, payload)`            | Announce something. Emit **after** the write, so handlers see the new state.                               |
| `ctx.on(event, handler, options?)`    | React to own and dependency events (each subscription has its own queue; `{ lanes: { of, max } }` handles events side by side, in order per lane). |
| `ctx.call(rpc, input?)`               | Call a dependency's RPC (5 s timeout).                                                                     |
| `ctx.hook` / `ctx.runHook`            | Tap a dependency's hook / run an own hook.                                                                 |
| `ctx.settings.get()` / `onChange(fn)` | The current, validated settings.                                                                           |
| `ctx.kv.get/set/delete/update`        | Declared keys (`kv: { name: schema }`); values must survive JSON. `update` is an atomic read-modify-write. |
| `ctx.lock(key, fn)`                   | Run `fn` one at a time per key, for read-await-write sections.                                             |
| `ctx.db`                              | The plugin's Drizzle database (`db: { schema }`).                                                          |
| `ctx.secrets`                         | Declared credentials (contract `secrets`), encrypted; user-settable ones are entered on the settings page. |
| `ctx.http.url(path)`                  | Absolute URL of an own route (OAuth redirect URLs).                                                        |
| `ctx.schedule.after/every/cron`       | Timers, disposed on stop.                                                                                  |
| `ctx.http.route(...)`                   | HTTP routes under `/api/p/<id>/` (webhooks, OAuth callbacks, uploads with `maxBodyBytes`).                 |
| `ctx.onDispose(fn)`                   | Custom teardown. Everything registered through `ctx` is cleaned up automatically.                          |
| `ctx.log`                             | A logger tagged with the plugin.                                                                           |

Without `--db`, the scaffold keeps the total in KV and shows the atomic KV update:

```ts
// src/server.ts as `pnpm create-plugin my-plugin` writes it
        press: async (_input, { who }) => {
          // kv.update reads and writes in one transaction, so two presses at once both count.
          const presses =
            (await ctx.kv.update(
              'presses',
              (current) => (current ?? 0) + ctx.settings.get().step,
            )) ?? 0;
          // Emit after the write: whoever reacts to the event already sees the new total.
          ctx.emit('my-plugin.pressed', { presses, by: who });
          return { presses };
        },
```

**The plugin database.** With `db: { schema }` the plugin gets its own Drizzle database. Tables
must be named `<id>_...` (the core refuses others). Define them in `src/db/schema.ts`, then run
`pnpm db:generate --name <change>` in the plugin folder: drizzle-kit writes a migration into
`drizzle/`, and the core applies it when the plugin starts. Never edit a migration that was
applied; add a new one. better-sqlite3 is synchronous, so a `ctx.db.transaction((tx) => ...)`
without `await` inside runs as one unit:

```ts
// plugins/currency/src/currencies.ts
export function createCurrency(db: CurrencyDb, input: CurrencyInput, now: number) {
  // The name check and the insert run in one transaction, so two creates with the same name
  // can't both pass the check. The caller turns `taken` into a declared failure.
  return db.transaction(() => {
    const taken = takenBy(db, input.name);
    if (taken !== undefined) return { ok: false, taken } as const;
    const id = randomUUID();
    db.insert(currencies)
      .values({ id, ...columns(input), archivedAt: null, createdAt: now })
      .run();
    return { ok: true, id } as const;
  });
}
```

A caller's mistake that a form shows by its field throws a `ValidationError` instead:

```ts
// plugins/commands/src/server.ts
        createForFlows: async ({ name }, meta) => {
          const parsed = CommandName.safeParse(name.trim().replace(/^!/, ''));
          if (!parsed.success) throw new ValidationError('name', parsed.error.issues);
          // ...
        },
```

**Errors.** Throw `ValidationError` for the caller's mistakes (the panel shows its issues on the
form fields). Return `fail(definition, details, message?)` from a `Result` RPC for outcomes the caller must
handle (`not-found`, `forbidden`, `rate-limited`, ...). Anything else that throws becomes an
`internal` error for browsers and counts toward the plugin's health.

## 5. The client

`src/client.ts` creates the panel client once, at module scope:

```ts
// plugins/hello/src/client.ts
export const api = createPluginClient(helloContract, {
  queries: {
    // Patched from the event: a press anywhere shows up without a refetch. `update` returns a
    // new object (never mutate), because the cache compares by reference.
    'hello.status': {
      update: { 'hello.pressed': (_data, event) => ({ presses: event.payload.presses }) },
    },
  },
  mutations: {
    // The event already updates every view, so a press needs no refetch.
    'hello.press': { invalidates: [] },
  },
});
```

Lists usually combine both: `refreshOn` when an event only says "this changed", `update` when its
payload holds the new value (`input` is the cached entry's input):

```ts
// plugins/variables/src/client.ts
    'variables.components': { refreshOn: ['variables.componentsChanged', 'core.listsChanged'] },
    'variables.overlayState': {
      update: {
        'variables.overlayChanged': (data, event, input) =>
          event.payload.instance === input.instance
            ? { shown: event.payload.shown, mode: event.payload.mode }
            : data,
      },
    },
```

- **Handles.** `api.<contract id>.<member>` mirrors the qualified name: `api.currency.balance`. Ids
  with dashes need brackets: `api['my-plugin'].status`. Pass dependency contracts in
  `dependencies` to get their namespaces too.
- **Queries** are the RPCs the contract marks `kind: 'query'`: `useQuery(input?, { enabled })`.
  Everything else is a mutation: `useMutation({ success?, error? })` with `mutate(input?)`.
  The client can't change that, so no client can turn a write into a query. Every RPC has
  `call(input?)`; every event has `useEvent(handler)`.
- **Freshness is declared once.** `queries` lists only queries that need live options; the
  others are plain queries. `refreshOn: [events]` refetches the query when an event
  arrives. `update: { event: (data, event, input) => next }` computes the new data from the
  payload without a round trip; `input` is the cached entry's input, so return `data` unchanged
  when the event is about something else.
- **Invalidation.** After a successful mutation, the client refetches its own contract's
  queries in this tab. `invalidates: [...]` replaces that list; `[]` turns it off when events
  already keep things live. Other tabs, users and overlays only learn about changes through
  events.
- **Toasts.** `useMutation({ error: 'Could not press' })` shows a toast on failure; a failed
  `Result` counts as a failure. Its description comes from the client's `failures` (one
  presenter per failure code, declared next to `mutations`), else from the reason's generic
  text, never from diagnostic `message`. Returned failures still invoke `onSuccess`; rejected
  calls invoke `onError`.

  ```ts
  // plugins/currency/src/client.ts
  failures: {
    'currency-not-found': () => 'This currency no longer exists.',
    'currency-name-taken': (failure) => `There is a currency called ${failure.error.name} already.`,
  },
  ```

  Each presenter receives exactly its failure, details included, without any type annotation.
  For text that depends on the component (a name from props), pass `presentFailure` to
  `useMutation`; it is typed from the RPC as well, and returning `undefined` falls back to the
  client's presenter.

- **Pending calls.** To show what a click did before the server confirms it, read the
  mutation's `usePending()` instead of changing cached data. It lists this tab's calls with
  their `status` (`pending`, `done`, `failed`), `slow` (no answer after 1 s) and `output`:

  ```tsx
  const calls = api.chat.send.usePending();
  const unconfirmed = calls.filter(
    (call) => call.status === 'failed' || !recent.some((message) => sentBy(call, message)),
  );
  ```

  Keep showing an entry until the query's own data contains it, so nothing shows twice. Failed
  calls stay (with the usual toast); done ones disappear after 60 s.

## 6. The panel

`src/panel.tsx` default-exports `definePanel(contract, { pages, widgets, settings? })`:

```tsx
// plugins/hello/src/panel.tsx
/**
 * The page: no save scope, so no surface or card. The main action sits in the page header
 * (PageActions); the value is shown plainly with its label.
 */
function OverviewPage() {
  const status = api.hello.status.useQuery();
  const press = api.hello.press.useMutation({ error: 'Could not press' });
  return (
    <div className={styles.page}>
      <PageActions>
        <Button
          variant="primary"
          loading={press.isPending}
          onClick={() => {
            press.mutate();
          }}
        >
          Press
        </Button>
      </PageActions>
      {status.data !== undefined ? (
        <div className={styles.stat}>
          <span className={styles.label}>Presses</span>
          <span className={styles.value}>
            <Numeric>{status.data.presses}</Numeric>
          </span>
        </div>
      ) : status.isError ? (
        // Only without data: a failed refresh keeps showing the last total.
        <LoadFailed
          what="the presses"
          onRetry={() => {
            void status.refetch();
          }}
        />
      ) : (
        <Spinner label="Loading" />
      )}
    </div>
  );
}

export default definePanel(helloContract, {
  pages: [{ path: 'overview', title: 'Hello', minRole: 'mod', component: OverviewPage }],
  // Keys must match the contract's widgets.
  widgets: {
    presses: {
      title: 'Hello',
      description: 'The total with a Press button',
      minRole: 'mod',
      component: Presses,
    },
  },
});
```

A widget that points at something the user may delete later shows that instead of an error:

```tsx
// plugins/variables/src/panel/ValueWidget.tsx
  if (variables.isPending) return <Spinner label="Loading the variable" />;
  if (variable === undefined) {
    return <p className={styles.muted}>This variable no longer exists</p>;
  }
```

- **Pages** live under `/p/<id>/<path>` and appear in the sidebar. `minRole` is `'owner'` by
  default; the server still checks every RPC.
- **Sidebar groups** are fixed by the core, not by plugins: `group` on a page is one of
  `'stream'`, `'chat'`, `'viewers'`, `'automation'`, `'misc'` or `'system'` (the sidebar shows them
  in that order, as Stream, Chat, Viewers, Automation, Miscellaneous and System). Pick the group by
  what the page is for, not by which plugin provides it (currency's page is Viewers > Currencies). A page without `group`, or with a group this panel doesn't know (a plugin built for a
  newer panel; the browser console warns), lands in Miscellaneous; every page of a
  `devOnly` plugin lands in Developer, whatever it declares. Owners and mods pin the pages they
  use most; a page's key for that is its path (`/p/<id>/<path>`).
- **Page tabs.** A feature with a live view and a setup is one entry with `tabs` (each
  `{ path, title, component }`, its own URL `/p/<id>/<page>/<tab>`), the live view first:
  currency's Currencies page has the tabs Balances and Setup. Moved pages keep their old URLs and
  pins with `redirects: { '<old path>': '<new path>' }`.
- **Page header.** The panel renders the page's title (`title`), the pin star and, for owners of a
  plugin with settings, a gear to its settings (System > Settings > the plugin). Don't repeat the
  title in the page. Put the page's own actions ("New quote", a "..." menu) into the header with
  `PageActions`; it renders nothing outside a panel page:

  ```tsx
  import { Button, PageActions, icons } from '@petalbot/ui-sdk';

  <PageActions>
    <Button variant="primary" icon={icons.Add} onClick={create}>
      New quote
    </Button>
  </PageActions>
  ```
- **Icons** come from the UI SDK's `icons` (Developer > Gallery lists them); plugins don't add an
  icon library.
- **Files.** A page that uploads a file (an import) posts it with `useApi()` to an own
  `ctx.http.route`, which may raise its body limit with `maxBodyBytes` (up to 16 MiB; WebSocket
  messages stay at 64 KiB). Downloads are plain links (`<a href download>`) to a `GET` route.
- **Links** to panel pages are plain `<a href="/p/currency/currencies">`: the panel navigates
  without reloading and asks first while the page has unsaved changes. Links with `target`,
  `download`, to another site or to a server path (`/api/...`, `/auth/...`) stay real page loads.
  Don't stop a link click's propagation (the panel handles it at the document); a clickable
  row with links in it skips clicks from inside an `a` instead.
- **Widgets** are keyed like the contract's `widgets`. Users can place the same widget several
  times; each instance has its own `config` and `instanceId`. A widget whose config has a
  required field opens a configure dialog when it's added, and a stored config that no longer
  fits the schema shows "Needs configuration". An instance is titled by the label of its
  first `choice()` field ("Deaths"), so make that label say what the widget shows.
- **Settings** get a generated form under System > Settings (one entry per plugin, reached from
  the gear on the plugin's pages too). Write a custom `settings` component
  (`SettingsFormProps<typeof contract>`: `values`, `schema`, `save(patch)`) only when the
  generated one can't express what you need; the scaffold deliberately has none.
- **Styling.** Use `@petalbot/ui-sdk` components (`Button`, `Field`, `Input`, `Status`, `Tag`, ...)
  and CSS Modules with the `--pb-*` tokens, so the plugin follows every color scheme and density.
  Follow the [design guide](design-guide.md): one surface per save scope, status only for
  exceptions, one primary button as the next step, 16 px icons.
- **Texts with values** (a reply your users can change) use `PillField`: values show as pills
  named by their breadcrumb, "Insert value" and `{` open the value picker, and a live preview
  renders the text. Pass `strict` when every value is in `groups`, and block Save while
  `unknownValues(text, groups)` finds one.
- **Save scopes** use `Surface` with `save`: its footer holds Save and Discard, and it asks before
  unsaved changes are discarded by leaving the page.
- **Labels work on their own.** A setting's description (`.describe()` or `meta({ description })`)
  becomes a toggletip next to its field, so it is extra information, not a substitute for a clear
  label. Give a setting a `title` without its unit and put the unit into `meta({ unit: 's' })`:
  the number box shows it after the value ("Usage reply cooldown per viewer" with "s"). The
  generated form checks values as they are typed (ranges, whole numbers, lengths, email and URL
  formats, required fields) and offers "Reset to default" for fields with a default.

## 7. Overlays

An overlay is a page OBS shows as a browser source. Declare it in the contract, then write
`src/overlays/<name>.tsx`:

```tsx
// plugins/hello/src/overlays/display.tsx
const overlay = createOverlayClient(helloContract, 'display', {
  queries: {
    'hello.status': {
      update: { 'hello.pressed': (_data, event) => ({ presses: event.payload.presses }) },
    },
  },
});

function Display({ config }: OverlayProps<OverlayConfig<typeof helloContract, 'display'>>) {
  const status = overlay.hello.status.useQuery();
  // Nothing while loading: OBS shows a transparent page.
  if (!status.data) return null;
  return (
    <div className={styles.overlay}>
      <span className={styles.label}>{config.label}</span>
      <span className={styles.value}>{status.data.presses}</span>
    </div>
  );
}

export default defineOverlay(helloContract, 'display', { component: Display });
```

- The overlay client has exactly the events and RPCs the contract's overlay declaration lists;
  the server enforces the same list.
- Render nothing while loading: the page is transparent, so OBS shows nothing.
- Style with CSS Modules and the stream theme's `--theme-*` tokens (`--theme-surface`,
  `--theme-text`, `--theme-space-4`, ...; the list is in [docs/api/ui-sdk.md](api/ui-sdk.md)),
  not the panel's `--pb-*`. Owners define themes in Stream > Stream themes and may pin a theme or
  override single tokens per instance, so your overlay follows their branding without code.
- Overlay bundles are served without a login (OBS has no session). Never put secrets in them.
- Owners create instances in Stream > Overlays. Each instance has its own config and its own OBS
  URL with a token; the panel shows a live preview (`preview` is true there).
- The create dialog asks only for the overlay and a name: a new instance starts without a config
  and shows nothing until its settings are saved on its page (next to the preview). The overlay
  host renders nothing while the stored config doesn't parse, so give a default to everything an
  instance can do without.
- The component also gets `instanceId`, so state that differs per instance (shown or hidden)
  can live in your plugin. A config the generated form can't edit (a list of looks) gets its own
  form: `definePanel(contract, { overlays: { <name>: { configure } } })`. The form is
  controlled: it gets `value` (the draft, `undefined` while the stored config doesn't fit the
  schema: show an empty state whose first pick makes a whole value), `onChange(next)`, `issues`
  (the draft's schema issues: show them by your fields) and `disabled`, plus `instanceId`. It has
  no Save of its own: the page saves the instance's name and config together from one footer, and
  waits ("Fix the configuration") while the draft is missing or has issues. A rule the form needs
  checked belongs on the contract's config schema (a refinement), not in form code. The
  [variables plugin](../plugins/variables/README.md) does both.

## 8. Testing

Server code is tested with `createTestHarness` from `@petalbot/testing`. It runs the plugin in a
real core on an in-memory database, with the real migrations:

```ts
// plugins/hello/test/server.test.ts
it('counts every press when many arrive at once', async () => {
  const harness = await createTestHarness(plugin);
  await Promise.all(Array.from({ length: 50 }, () => harness.call('hello.press')));
  await expect(harness.call('hello.status')).resolves.toEqual({ presses: 50 });
  await harness.stop();
});
```

The harness has `call(rpc, input?)`, `emit(event, payload)` (as a dependency would),
`events` (everything emitted), `idle()` (wait for queued handlers), `updateSettings(patch)` and
`stop()`. Options: `settings` (typed from the contract) and `fakes` for dependencies' RPCs.

UI code is tested with `renderPluginUi` from `@petalbot/testing/ui`, against a fake server that
the test drives. Mark such files with `// @vitest-environment happy-dom`. Test what a page does
(the calls it makes, retries, guards), not how it looks:

```tsx
// plugins/hello/test/panel.test.tsx
it('a failed status query shows Try again and retries', async () => {
  const { server } = renderPluginUi(<Page />);
  await waitFor(() => {
    expect(server.calls('hello.status')).toHaveLength(1);
  });
  act(() => {
    server.fail('hello.status', 'internal', 'Down');
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => {
    expect(server.calls('hello.status')).toHaveLength(2);
  });
});
```

`server.answer(rpc, result)` and `server.fail(rpc, code, message)` answer the latest call of that RPC;
`server.emit(event, payload)` sends an event; `server.calls(rpc)` lists the calls. `PageActions`
render into a banner named "Page actions".

## 9. Iterate and ship

- **Develop** in `pnpm dev`: saves rebuild and reload the plugin; the panel swaps in the new
  bundle; a plugin that failed to start is retried after the next successful build.
- **Check** with `pnpm check` before committing.
- **Production** (`pnpm build`, then `pnpm start`): new plugins start **disabled**; the owner
  enables them in System > Plugins. After rebuilding a plugin, use System > Plugins > Reload.
- **Not built.** A plugin folder without `dist/build.json` (or with one from an older tooling)
  is listed under System > Plugins as "Not built". Run `pnpm build` in it, or start `pnpm dev`.
- **Dependencies between plugins.** List them in `package.json` (`petalbot.dependencies`,
  `optionalDependencies`, with semver ranges of the contract versions) and pass the contracts to
  `definePlugin({ dependencies: [...] })`. Both lists must match. Enabling a plugin offers to
  enable its dependencies.

## 10. Watch out for

- **Clients live at module scope.** The React Compiler needs the hooks behind `api` to be the
  same functions on every render; never create a client inside a component.
- **Query data is immutable, so `update` returns new objects.** The cache and the compiler
  compare by reference; a mutated object never re-renders.
- **Events have no replay, so displayed state comes from a query.** A component that mounts
  later missed every earlier event; use `useEvent` only for things that happen (sounds, alerts).
- **Emit after the write.** Handlers and refetches triggered by the event must see the new state.
- **Use `kv.update`/`lock` for concurrent writes; a hung `lock` blocks its key.** "Read, await,
  write" loses updates when two calls overlap. Keep the code inside a lock short and give
  awaited calls timeouts.
- **KV values must survive JSON.** No `Date`, `Map`, `undefined` fields or class instances.
- **Use the SDK codecs for dates and bigints in exposed data.** `codecs.isoDate()` and
  `codecs.bigintString()`; plain `z.date()` can't travel to the browser.
- **Timers go through `ctx.schedule`, cleanup through `onDispose`.** A bare `setInterval`
  survives a reload and keeps running with stale code.
- **UI code never imports server code.** The contract, the client and `@petalbot/ui-sdk` only;
  ESLint enforces it.
- **A reload resets UI state.** Each rebuild remounts the plugin's components and stores.
- **Overlay bundles are public.** Anyone with the URL path can download them.
- **Overlay pages block inline scripts and `eval`.** Their CSP allows only scripts from the
  bundles, so inline handlers, `javascript:` URLs and `new Function` fail outside `pnpm dev`.
- **No Tailwind: use ui-sdk components, CSS Modules and `--pb-*` tokens** (`--theme-*` in
  overlays). Class names from a runtime-loaded bundle are missing from the panel's CSS.
- **Settings need defaults.** A fresh install starts without stored settings.
- **Contract changes follow semver.** Dependents declare version ranges; a breaking change
  without a major bump breaks them at runtime.
- **New overlay files need a `pnpm dev` restart.** The watcher fixes its entries when it starts.
- **Never edit applied migrations.** Add a new one with `pnpm db:generate --name <change>`.
- **Table names need the `<id>_` prefix.** The core refuses other tables.

## 11. When to use what

**Event vs. hook vs. RPC vs. provider**

| Use ...      | when                                                                        | Example                                      |
| ---------- | --------------------------------------------------------------------------- | -------------------------------------------- |
| an event   | something happened and anyone may react; the emitter doesn't wait           | `hello.pressed`, `stream.follow`             |
| a hook     | other plugins may change or veto something before it happens (awaited)      | a moderation plugin vetoing a chat message   |
| an RPC     | a caller needs an answer or asks the owner to do something                  | `hello.press`, `currency.balance`            |
| a provider | the owner defines an interface that other plugins implement, per connection | `chat` platform slot implemented by `twitch` |

**`refreshOn` vs. `update` vs. invalidation**

| Use ...                      | when                                                                   | Example                                      |
| -------------------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| `refreshOn`                | an event means "this changed", but its payload doesn't hold the answer | the currencies on `currency.changed`         |
| `update`                   | the payload holds the new value; busy streams                          | `hello.status` patched from `hello.pressed`  |
| invalidation (the default) | this tab changed something no event announces                          | a settings-like mutation without an event    |
| `invalidates: []`          | events already keep every view live                                    | `hello.press`                                |

**`useQuery` vs. `useEvent`**

| Use ...      | when                                             | Example                                 |
| ---------- | ------------------------------------------------ | --------------------------------------- |
| `useQuery` | showing what _is_: anything rendered as state    | a total, a list                         |
| `useEvent` | reacting to what _happened_, once per occurrence | a sound on a follow, an alert animation |

Effects on query data are no replacement for `useEvent`: they fire on loads and refetches, miss
repeated values and lose the cause.

**Where data lives**

| Use ...          | for                                                 | Example                            |
| -------------- | --------------------------------------------------- | ---------------------------------- |
| settings       | plugin-wide options the owner edits                 | the scaffold's `step`              |
| widget config  | per placed widget                                   | which variable a widget shows      |
| overlay config | per overlay instance (per OBS scene)                | the scaffold overlay's label       |
| KV             | a few values the plugin owns, small and JSON-shaped | the scaffold's total               |
| the plugin DB  | records, lists, anything you query or that grows    | currencies and balances            |
| secrets        | tokens and passwords                                | a Twitch OAuth token               |

**`kv.update` vs. `lock` vs. a DB transaction**

| Use ...             | when                                                               |
| ----------------- | ------------------------------------------------------------------ |
| `kv.update`       | the new KV value depends only on the old one                       |
| one SQL statement | the same for a DB row (`UPDATE ... SET value = value + ? RETURNING`) |
| a DB transaction  | several statements that must happen together, with no `await`      |
| `lock`            | an `await` must sit between reading and writing (e.g. an API call) |

**Client store vs. query vs. component state**

| Use ...                          | for                                                                   |
| ------------------------------ | --------------------------------------------------------------------- |
| a query                        | data the server owns, including buffers of recent events (via an RPC) |
| a client store (`createStore`) | UI state shared between components: drafts, filters, a selection      |
| component state                | UI state of one component                                             |

**Page vs. widget vs. overlay**

| Use ...      | for                                                   | Example             |
| ---------- | ----------------------------------------------------- | ------------------- |
| a page     | managing things: lists, forms, history                | the Commands page   |
| a widget   | a glance or one action on the dashboard, per instance | a total with Press  |
| an overlay | what viewers see on stream                            | a total in OBS      |

**`Result` vs. throwing**

| Use ...                    | when                                                                       |
| ------------------------ | -------------------------------------------------------------------------- |
| `Result` (`ok` / `fail`) | an expected outcome the caller handles: not found, forbidden, rate-limited |
| throw `ValidationError`  | the caller sent something invalid (shown on the form field)                |
| let it throw             | a bug or an outage; the caller sees `internal`                             |

## 12. Platforms and providers

Plugins never talk to Twitch, YouTube or Kick themselves. Two **domain** plugins describe what
platforms offer, platform-neutrally:

- **`chat`** ([plugins/chat](../plugins/chat/README.md)): messages in (`chat.message`), messages
  out (`chat.send`, `chat.reply`, `chat.broadcast`), moderation (`chat.delete`, `chat.timeout`),
  the `chat.beforeSend` hook and the Chat widget.
- **`stream`** ([plugins/stream](../plugins/stream/README.md)): community events
  (`stream.follow`, `stream.subscription`, `stream.giftSubscription`, `stream.raid`,
  `stream.support`, `stream.online`, `stream.offline`) and the Activity widget.

**Platform plugins** (`twitch`, later others) implement the domains through **providers**, once per
**connection** (`twitch:robin`). A consumer written against `chat` works on every platform,
including ones added later.

### Using the domains

Depend on the domain like on any plugin (section 9): in `package.json`, list it under
`petalbot.dependencies` (`"chat": "^3.0.0"`) and add the package (`"@petalbot-plugin/chat":
"workspace:*"`), then import its contract from `@petalbot-plugin/chat/contract`:

```ts
import { chatContract } from '@petalbot-plugin/chat/contract';

export default definePlugin(greeterContract, {
  dependencies: [chatContract],
  setup(ctx) {
    ctx.on('chat.message', async ({ payload: message }) => {
      // The bot's own messages arrive here too: never react to them.
      if (message.fromBot || message.text !== '!hello') return;
      const result = await ctx.call('chat.reply', { to: message, text: 'Hi!' });
      if (!result.ok) ctx.log.warn('Could not greet', { reason: result.reason });
    });
  },
});
```

- **Targets.** `{ connection: 'twitch:robin' }`, or `{ platform: 'twitch' }` for that platform's
  default connection (or its only one). Replies go where the message came from.
- **Exact results.** Each operation declares its variants: the closed `reason` is a generic
  category and `error.code` identifies the precise typed payload. `message?` is diagnostic.
  Ambiguous platform targets use `custom` / `ambiguous-target`; absent connections and platforms
  have distinct `not-found` codes. See the [complete chat table](../plugins/chat/README.md#failure-contract).
- **Replies.** `chat.reply` answers natively where the platform can (`delivery: 'native'`), else
  the platform mentions the author in its own syntax (`delivery: 'mention'`).
- **`chat.broadcast`** sends to every connection at once (or those of `platforms` /
  `connections`) and returns one result per connection; one failure blocks no other.
- **`chat.beforeSend`** lets a plugin rewrite or veto every outgoing message (send, reply,
  broadcast), e.g. a filter: `ctx.hook('chat.beforeSend', (input, { veto }) => ...)`.
  `input.actor` says who caused the send: a panel user, a viewer (through a flow) or a plugin.
- **Timeouts are the domain's business.** `chat.send`, `chat.reply` and `chat.broadcast` declare
  15 s in their contract (a send may wait in the platform's rate limiter), so callers pass no
  `timeoutMs`.
- **`chat.connections()`** lists the connections and what each can do (`capabilities`).
- **Stream events** carry `source` like chat messages; an event a platform doesn't have is never
  emitted for it.

### Writing a platform plugin

A platform plugin depends on `chat` and/or `stream` (usually as **required** dependencies: it does
nothing useful without them) and **provides** one registration per connection. The key is the
connection id, `<platform>:<channel>`; the domain reads the platform from it. The reference
implementation is [`plugins/twitch`](../plugins/twitch/README.md): one adapter module wraps the
platform library, so everything else is tested against a fake of it.

```ts
const conn = ctx.provide('chat.platform', `twitch:${login}`, {
  // What the domain shows and resolves targets with; required because the slot declares it.
  info: { channel: login, displayName, isDefault: true },
  // The domain calls these. Every method is optional.
  methods: {
    send: async ({ text }) => {
      const result = await limiter.schedule(() => api.send(text));
      if (!result.ok) return result; // slot explicitly selects rateLimitedFailure
      return toDomainSendResult(result.value); // map platform response to domain definitions
    },
  },
});
// Inbound: the domain adds `source` from the key and emits chat.message.
conn.push('message', { id: msg.id, user, text, timestamp, fromBot });
// Optional: `platformLabel` ("Twitch") and `accent` ("#9146ff") in `info` name and color the
// platform on pages; methods `findUsers` (batch lookup) and `presentViewers` (who is in chat).
// Info changed (e.g. another connection became the default):
conn.update({ channel: login, displayName, isDefault: false });
```

- **Provider failures belong to the domain.** Import its failure definitions and use
  `fail(definition, details, diagnostic?)`; private platform codes cannot escape through the
  slot. Helix send rate-limit drops map to SDK `rateLimitedFailure`, other send drops to
  `messageRejected`, permission refusals to `permissionDenied`, identifiable missing messages
  to `messageNotFound` (reply/delete), identifiable missing users to `userNotFound` (timeout),
  and other request failures to `providerError`. Unexpected exceptions, and methods that take
  longer than their timeout (12 s for `send`/`reply`), are logged and mapped to the same declared
  `providerError` by the domain.
- **Rate limiting lives in the provider** (`createRateLimiter`, one per connection), not in the
  domain. `rate-limited` always means "not sent".
- **Own the reply fallback.** Without native replies, mention the author in the platform's own
  syntax and answer `delivery: 'mention'`; the domain never rewrites text.
- **Set `fromBot`** on messages written by the bot's account. The domain drops a message id it
  already has for that connection, so redelivered messages are harmless.
- **Pushes are validated at once.** A malformed payload throws `ValidationError` in your plugin;
  the domain never sees it. Pushes arrive at the domain in the order you made them.
- **Connections live as long as their provider.** Disposing it (`conn.dispose()`), or stopping the
  plugin, removes the connection. A restart of the domain keeps it: there is nothing to register
  again.
- **`stream` works the same way:** `ctx.provide('stream.platform', key, { info: { channel,
  displayName, live?, since? } })` and `conn.push('event', { type: 'follow', user })`. The live
  status comes from the info only: on every transition call `conn.update({ ..., live, since })`
  besides pushing `online`/`offline`. The domain doesn't de-duplicate stream events; the platform
  must (or its library does: Twurple drops repeated EventSub messages for `twitch`).

### Setup on System > Accounts

A platform's whole setup (its application credentials and the accounts it connects) lives on the
core's System > Accounts page, one section per platform, not on a page of its own:

- Set `"accounts": true` in the `petalbot` manifest of `package.json`. The page lists the
  platform from it in every state (stopped, failed), with a note when it isn't running.
- Give `definePanel` an `accounts` component (no props; it uses the plugin's own client). The
  page renders it inside a surface titled with the plugin's name; render `SurfaceSection`s.
- Build credentials from the ui-sdk rows: `CopyValue` for what the platform must be told (the
  redirect URL), `SettingValue` for a setting of your contract (the client ID) and `SecretValue`
  for a user-settable secret (the client secret). The secret's value never reaches plugin code.
  The rows show only to owners; decide what mods see (Twitch: a line when the application isn't
  set up, and the accounts with their Connect actions only with the permission).
- System > Settings lists the platform with a link to Accounts instead of a form, and its pages
  get no settings gear. Point OAuth redirects back at `/admin/accounts`.

### Owning a provider slot

A domain declares its slot in the contract with up to four parts: `key` (a string schema for the
keys), `info` (an object schema providers register with), `methods` (domain -> provider, each may
declare `timeoutMs`; default 5 s) and `inbound` (provider -> domain, by name).

It resolves the slot with `ctx.providers('chat.platform')`:

- `list()` and `get(key)` give handles: `key`, `pluginId`, `info`, `methods`, `has(method)` and
  `call(method, input)`, which validates input and output and applies the method's timeout.
- `on(name, (payload, provider) => ...)` handles one kind of push. A plugin's handlers of one slot
  run one at a time, in push order; pushes while the domain isn't running are dropped.
- `onChange(fn)` reports every provider that comes, updates its info or goes (`added`,
  `updated`, `removed`), with no replay: read `list()` at setup.

Ownership needs no checks: a plugin can only push through its own registration, so build
`source` from `provider.key` (`sourceOf(key)` from `@petalbot/sdk`). Check `handle.has(method)`
before running hooks for an operation the provider can't do.

### Testing

- **Consumers** fake the domain's RPCs and emit its events:
  `createTestHarness(greeter, { fakes: { chat: { rpc: { reply: async () => ({ ok: true, messageId: 'r1', delivery: 'native' }) } } } })`,
  then `harness.emit('chat.message', message)`.
- **Platform plugins** read what they pushed with `harness.pushed('chat.platform', 'twitch:robin')`
  (after `await harness.idle()`), and call their own provider the way the domain would:
  `harness.provider('chat.platform', 'twitch:robin')`.
- **Domains** get fake providers: `providers: { 'chat.platform': { 'twitch:test': { info, methods } } }`,
  or mid-test `const conn = harness.addProvider(slot, key, { info, methods })`, which returns the
  handle to `push`, `update` and `dispose` with (see `plugins/chat/test`).

## 13. Flow blocks

Flows (built in the panel, run by the core) use what plugins mark in their contract. There is no
new primitive: a step is an RPC you already wrote and tested.

```ts
// plugins/currency/src/contract.ts, shortened
events: {
  // A trigger. `filter` names top-level payload fields a flow can pin ("only this currency").
  balanceChanged: {
    schema: BalanceChanged,
    flow: { label: 'Balance changed', group: 'viewers', filter: ['currency'] },
  },
},
rpc: {
  // A mutation is a step; its success fields are what later steps can use.
  add: { input: AddInput, output: BalanceResult, flow: { label: 'Add to balance', group: 'viewers' } },
  // A query is a value, used inline in templates, checks and settings.
  balance: { kind: 'query', input: BalanceRef, output: Result(...), flow: { label: 'Balance' } },
},
```

- **Mark only what a flow should do.** Plumbing (`chat.ingest`) and dangerous admin actions
  (disconnecting an account, deleting data) get no `flow`. `flow` is the grant: the engine calls
  a marked RPC regardless of `expose`, which is for browsers.
- **Labels.** `flow.label` names the block and `flow.description` says what it does. A field
  with `.meta({ title, description })` gets the title as its label and the description as its
  (i) text (`name: z.string().meta({ title: 'Name', description: 'With or without @.' })`); a
  field with only `.describe()` uses that as its label; else the key is the label
  (`newBalance` -> "New balance"). Same convention as the settings forms.
- **Groups.** `flow.group` (`stream`, `chat`, `viewers`, `automation` or `system`, the sidebar's
  groups) is where the editor's pickers list the block. Without one it lands under
  Miscellaneous. The pickers' search finds blocks by label, description and group, so write the
  description with the words people would search for.
- **Summaries.** `flow.summary` names the input or output a run's result line shows for a step
  (`summary: 'text'` on `chat.send`, whose only output is an id). Without one, the first
  readable output is shown. A key that is neither an input nor an output is ignored.
- **Lookups as steps.** A query whose input nobody can default (a name to look up) is better as a
  step than as a value: `step: true` on its `flow` lists it with the steps, and later steps use
  its outputs. Find viewer (`chat.findViewer`) is one. A step whose success is a `Viewer` (a
  query or a mutation) has a single output `viewer`: later steps read `steps.<name>.viewer`
  (also its extra fields, `steps.<name>.viewer.badges`). A failure fails the step like a
  mutation's.
- **People are Viewers.** An input that acts on a person takes the SDK's `Viewer` (a platform user
  plus `platform` and `connection`); flows bind it to the trigger's `user` by default
  (`chat.timeout({ viewer, seconds })`). In an event payload with a `source`, every user-shaped
  field (`id`, `login`, `displayName`) becomes a Viewer for flows, so `raid.from` works too.
  Users are recognized by shape, so don't give other objects that shape.
- **Channels.** `ConnectionId` and `Target` inputs default to the trigger's connection.
- **Filters and "Only when".** A flow may start from several triggers. Each one pins your
  `filter` fields to fixed values (with choice dropdowns), and may add "Only when" checks on its
  payload and on variables (`raid.viewers is at least 10`). Events that fail them start no run, so
  emit one event per real happening and put what flows want to check into the payload.
- **Pickers.** A `choice('<own rpc>')` field in an event payload or an RPC input gets a dropdown in
  the editor and is listed (and re-bound) on import, like in settings. `choice(rpc, { create, createLabel })` adds
  `+ New <createLabel>...` to a trigger filter's dropdown, calling your `create` mutation.
- **Values typed per item.** When a payload field's shape depends on which item fired (a command's
  arguments per command), mark it on the trigger and list the types from a query:

  ```ts
  used: {
    schema: z.object({ command: choice('x.commands'), args: z.record(z.string(), z.unknown()) }),
    flow: {
      label: 'Command used',
      filter: ['command'],
      fields: { by: 'command', at: 'args', rpc: 'x.argTypes', refreshOn: 'x.changed' },
    },
  },
  // argTypes: { kind: 'query', output: TriggerFields } answers
  // { [command]: { user: { label: 'User', optional: false, type: { kind: 'viewer' } } } }
  ```

  A flow that pins `command` can use `used.args.user` as a Viewer; without a pinned value `args`
  has no fields. The engine reads the query when it builds its blocks and again after `refreshOn`.
- **Atomic steps.** "Deduct 100 if they have it" is one step that succeeds or fails. Flows never
  check-then-act on your data; that races.
- **`retryable: true`** promises that a `rate-limited` failure of the whole RPC changed nothing.
  Only then do flows offer "Retry up to N times". Steps that must not double-apply should be
  idempotent: a timed-out step may still complete.
- **Failures.** Return `Result` failures with honest reasons: `not-found`, `forbidden`,
  `unsupported` and `custom` read as expected outcomes, `platform-error` and `rate-limited` (and
  anything thrown) as errors in the run log.
- **Versions.** Flows remember each block's contract major. A major bump or removing a mark
  switches the flows that use it off ("Needs attention"); a stopped plugin doesn't.
- **Who called.** Flow calls arrive with `caller: 'core'`, the viewer (or the flow) as `actor` and
  `via: { kind: 'flow', flowId, name, runId }`.

### How blocks look in the editor

Plugin authors declare nothing extra for the editor; it reads the contract.

- **Rows.** A step shows its `flow.label`, the plugin muted on the right, and one `key: value`
  line per setting (the input's key, e.g. `text: "Hi {user.displayName}!"`). Keep keys short
  and plain: they are what people read.
- **Types and "optional".** Every value shows its type (`text`, `whole number`, `yes/no`,
  `viewer`, `channel`, `list of ...`, `object`). Fields that are optional, defaulted or nullable
  are marked "optional" in the picker (`Reply to  object, optional`); flows must expect them to be
  missing.
- **Folding.** An input that is optional and unset, or still bound to its default (a `Viewer` to
  `user`, a `Target` to the trigger's connection, an object to the trigger's payload), is not
  shown on the row and sits under "More options" in the side panel. Name inputs so the defaults
  are right most of the time (`chat.delete({ target, messageId })` shows only `messageId`).
- **Choices.** A `choice()` field shows its choice's label (a currency's name), not the stored id.
- **Outputs.** The success fields of a step's result are listed as "Later steps can use", as
  `steps.<step name>.<field>`.

### Variables and the core contract

Variables are the user's plain state (counters, flags); flows change them. Plugins read them
through the core contract (`coreContract` from `@petalbot/sdk`, see
[plugin-api.md](api/plugin-api.md)) but never write them: a plugin's own state stays in the
plugin, reaches flows as flow-marked queries and events, and changes through its own atomic
steps. The core's write and run RPCs are browser-only: a widget button may call them, the core
checks who pressed. To count things on stream, use variables and the bundled
[variables plugin](../plugins/variables/README.md), not a plugin of your own.

Which blocks the domains offer: [chat](../plugins/chat/README.md#flow-blocks),
[stream](../plugins/stream/README.md#flow-blocks), [currency](../plugins/currency/README.md#flows-and-other-plugins).
Templates and the type language: [packages/flows](../packages/flows/README.md).

### Shipping commands

A plugin can ship chat commands (`!points add @user 5`) and argument types through the
[commands plugin](../plugins/commands/README.md)'s two provider slots. List `commands` as an
optional dependency (`"commands": "^2.1.0"` in `petalbot.optionalDependencies`,
`optionalDependencies: [commandsContract]` in `definePlugin`) and register in `setup`:

```ts
ctx.provide('commands.pluginCommand', 'currency:points', {
  info: {
    label: 'Points',
    name: 'points', // the default name; the user may rename it
    aliases: [],
    entries: [
      {
        sub: 'add', // `null` for the command without a subcommand
        args: [
          { name: 'user', type: 'viewer', required: true },
          { name: 'amount', type: 'currency:amount', required: true },
        ],
        role: 'mod', // the default "who can use it"
        limits: { cooldownSeconds: 0, viewerCooldownSeconds: 0, perShow: 0, perViewerPerShow: 0, countAcross: 'all' },
        replies: {
          added: { label: 'Added', template: 'Gave {amount} to {target}.', values: ['amount', 'target'] },
          notEnough: { label: 'Not enough', template: 'You only have {balance}.', values: ['balance'], advanced: true },
        },
      },
    ],
  },
  methods: {
    run: async ({ sub, args, user, message }) => {
      // Do the work, then name the reply text to send and its values.
      return { outcome: 'done', reply: 'added', values: { amount: args.amount, target: 'Robin' } };
    },
  },
});
```

- **The commands plugin runs the rules**: on/off, who can use it, cooldowns, caps and argument
  parsing (with usage replies) all happen before `run`. `args` are parsed values: a `viewer` is a
  `Viewer`, a `number` a number, a `time` milliseconds, a `duration` seconds.
- **Outcomes.** `done` means it worked: the use counts toward the caps and the flow trigger
  "Command used" fires (only now, so a flow never runs ahead of your work). `refused` means
  nothing happened ("not enough points"): the reply goes out, cooldowns start, caps don't count,
  no trigger. A throw or a timeout (10 s) sends nothing and counts nothing.
- **Mark replies for things that went wrong** with `advanced: true`: the Commands page folds them
  under "More options" next to the usage reply, so the replies people change most stay in view.
- **Never hardcode chat text.** Return a reply key; its template renders through `core.render`
  with your `values` plus `user` and `command`. The user can change every text on the Commands
  page, plus the name, aliases, who can use it and the limits, never what `run` does.
- **Argument types.** `ctx.provide('commands.argumentType', 'currency:amount', { info: { label:
  'Amount', placeholder: '<amount>', valueType: { kind: 'number', integer: true }, problems: {
  tooMuch: { label: 'More than you have', template: 'You only have {balance}.', values: ['word',
  'balance'] } } }, methods: { parse: ({ text, user, connection }) => ... } })` answers `{ ok:
  true, value }` or `{ ok: false, problem: 'tooMuch', values: { balance } }`. Declare every
  problem `parse` may name: its text is an argument message the user can change (Commands page >
  "Argument messages"), rendered with your `values` plus `word` and used as the usage reply's
  `{problem}`. Values read as text (an object as JSON, at most 100 characters). An undeclared
  key falls back to "I can't read ..." and logs a warning. Your own commands and the user's can
  use the type.
- **Report what you used.** `run` may answer `args` (e.g. `{ amount: 120 }` for a typed `all`):
  they replace the parsed values of the same name in the "Command used" trigger and in
  `{command.args}`, so flows see what really happened.
- **Lists.** For a reply like "Top: 1. Robin (1200), 2. Kim (900)", declare the per-item text as a
  reply with `item: true` (never sent alone) and answer `lists: { list: { reply: 'place', items:
  [{ rank: 1, viewer: 'Robin', amount: 1200 }, ...] } }`: each item renders with the user's text
  and they are joined with `, ` into `{list}`.
- **Previews.** Give reply texts `samples` (`{ amount: 120, viewer: 'Kim' }`) so the Commands
  page previews read like real replies; an item text also takes `items` (two or three example
  items) and `into` (the list value it fills).
- When your plugin stops, its commands stop matching and show greyed on the Commands page; the
  user's changes are kept.
- The [currency plugin](../plugins/currency/README.md) is a full example: `!points` with
  subcommands, `!top` with a list, `!give`, and the Currency and Amount argument types.

## 14. Glossary

- **Actor:** who caused a call or an event: a panel user, an overlay, a plugin, a chat viewer or a
  flow. RPC implementations get it as `actor` (`who` is its display label); it travels along
  nested calls and the events they emit.
- **Caller:** who called an RPC: a plugin id, or `'client'` for the panel and overlays. RPC
  implementations get it with `client` and `who` (section 4).
- **Choice:** a string field (`choice('<plugin>.<rpc>')`) whose valid values an RPC lists at
  runtime; forms show it as a select (section 3).
- **Connection:** one platform account the bot is attached to, e.g. `twitch:robin`. Providers
  are keyed by connection (section 12).
- **Contract:** the isomorphic description of a plugin's events, RPCs, hooks, providers,
  settings, widgets and overlays (section 3).
- **`ctx`:** the plugin context `setup` receives: events, RPCs, storage, timers (section 4).
- **Domain:** a platform-neutral plugin such as `chat` or `stream` that defines what platforms
  offer; platform plugins implement it through providers (section 12).
- **Event:** a fire-and-forget announcement with a validated payload (section 3).
- **Exposure:** which members the panel (with a minimum role) and overlays may use: `expose` on
  events and RPCs (section 3).
- **Hook:** an awaited pipeline the owner runs and other plugins tap to change or veto its input.
- **KV:** per-plugin key-value storage for declared, JSON-shaped values (section 4).
- **Live query:** a query kept fresh by events through `refreshOn` or `update` (section 5).
- **Member:** one event, RPC, hook or provider slot of a contract.
- **Mutation:** an RPC without `kind: 'query'`; clients get `useMutation` for it (sections 3
  and 5).
- **Overlay / overlay instance:** an OBS page a plugin defines / one configured copy of it with
  its own URL and token (section 7).
- **Plugin DB:** the plugin's own Drizzle/SQLite database with `<id>_` tables (section 4).
- **Preset:** a user's named dashboard layout, holding widget instances.
- **Provider and slot:** a slot is an interface a contract defines; a provider is another
  plugin's implementation of it for one connection (section 12).
- **Qualified name:** `<contract id>.<member>`, e.g. `hello.pressed`; the only way names are
  written.
- **Query:** an RPC with `kind: 'query'`: it only reads, and clients get `useQuery` for it,
  cached per input (sections 3 and 5).
- **`Result`:** an RPC output that is `{ ok: true, ... }` or `{ ok: false, reason, error: { code, ...details }, message? }`
  (section 4).
- **RPC:** a validated request-and-response call (section 3).
- **Secrets:** encrypted per-plugin values such as tokens; never sent to the panel. Declared in the contract; the owner enters user-settable ones in the Secrets card.
- **Settings:** plugin-wide options from the contract's schema, edited in the panel (section 6).
- **Target:** where a platform operation goes: `{ platform }` (its default connection) or
  `{ connection }` (section 12).
- **Veto:** a hook handler's answer that stops the action: `(input, { veto }) => veto(reason)`.
- **Widget / widget instance:** a dashboard tile a plugin defines / one placed copy of it with
  its own config (section 6).

### Declaring exact failures

The [SDK Result example](api/plugin-api.md#errors-and-results) shows hierarchical group/entity
errors, a custom queue failure, exact narrowing and an explicit client presenter. Every Result
builder needs a failure list (`[]` for success only); adding a variant to an operation is a major
contract change. The SDK/UI SDK are now `1.0.0`; plugins target API 2 only. Rebuild existing
plugins.

Provider slots and their methods select exact unions too. The
[chat failure table](../plugins/chat/README.md#failure-contract) is authoritative for platform
implementers. Reuse owner definitions even when a platform has its own private error schema.
For codec-backed detail fields, a producer returns schema input and consumers receive decoded
output; forwarding through another boundary requires `z.encode(OutputSchema, decodedResult)`.
Plain JSON details pass straight through.
