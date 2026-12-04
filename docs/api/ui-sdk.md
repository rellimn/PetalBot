# PetalBot UI SDK (`@petalbot/ui-sdk`)

Everything panel and overlay code needs: a typed client, React hooks, components and theme tokens. When to use which component, and how pages look and behave, is in the [design guide](../design-guide.md). The panel and the overlay host share their copy with plugin bundles through the import map, so state (connection, toasts, query cache) is shared too.

## Client

```ts
// src/client.ts: once, at module scope (modelled on the variables plugin's)
export const api = createPluginClient(variablesContract, {
  dependencies: [chatContract],
  queries: {
    'variables.components': { refreshOn: ['variables.componentsChanged'] },
    'variables.overlayState': {
      update: {
        'variables.overlayChanged': (data, event, input) =>
          event.payload.instance === input.instance
            ? { shown: event.payload.shown, mode: event.payload.mode }
            : data,
      },
    },
  },
  mutations: { 'variables.showOverlay': { invalidates: [] } },
});

// components
const list = api.variables.components.useQuery(); // RPC without input
const state = api.variables.overlayState.useQuery({ instance: id }, { enabled: open });
const show = api.variables.showOverlay.useMutation({ error: 'Could not show the overlay' });
show.mutate({ instance: id });
await api.chat.send.call({ text: 'hi' }); // also outside components
api.variables.overlayChanged.useEvent((event) => playSound());
```

- **Shape:** `api.<contractId>.<member>` mirrors the qualified name. There's one namespace for the own contract and one per dependency, with only the members the client may use: for the panel, RPCs with `expose.panel` and events exposed to `panel`; for an overlay, what its declaration lists.
- **Read or write comes from the contract:** RPCs with `kind: 'query'` get `useQuery(input?, { enabled, refetchInterval, keepPrevious })` (a TanStack query; `keepPrevious` keeps showing the last answer while a new input loads, for filters and growing limits). All other RPCs get `useMutation({ success?, error?, presentFailure?, onMutate?, onSuccess?, onError?, onSettled? })` (a TanStack mutation; `mutate()` takes no argument for RPCs without input). Every RPC has `call(input?)`, and every event has `useEvent(handler)`. `queries` accepts only query RPCs and `mutations` only mutation RPCs; a query not listed in `queries` is a plain query. `failures` maps failure codes to presenters (see [Failure presentation](#failure-presentation)).
- **Freshness is declared once per client, not per component:**

| Option                                            | On the event                           | Round trip | Good for                                             |
| ------------------------------------------------- | -------------------------------------- | ---------- | ---------------------------------------------------- |
| `refreshOn: [events]`                             | refetches the query (payload ignored)  | yes        | the default; lists; payloads without the full answer |
| `update: { event: (data, event, input) => next }` | computes the new data from the payload | none       | busy streams, payloads that carry the new value      |

`update` runs once per cached entry (one per input); `input` is that entry's input. Return `data` unchanged when the event doesn't concern the entry, and a new object when it does (never mutate). It only runs when the entry has data and no fetch is in flight; otherwise the query refetches. Live queries refetch after a reconnect.

- **Invalidation:** after a successful mutation, every query of the client's own contract (listed in `queries` or not) is refetched in this tab. `mutations: { name: { invalidates: [...] } }` replaces that list, and `[]` turns it off. Other tabs, users and overlays only learn about changes through events, so state that others display must be announced with an event.
- **Toasts:** `success` and `error` (a string or a function) raise a toast. A decoded Result failure uses the mutation's `presentFailure`, then the client's `failures` presenter for its code, then the category fallback; diagnostic `message` is never used automatically. Returned failures still resolve the mutation (`isSuccess`, `onSuccess`); only rejected calls invoke `onError`. Successful values alone trigger the success toast. Invalidation runs for every resolved value, including returned failures.
- **Pending calls:** a panel client's mutation handles also have `usePending()`: this tab's calls of that RPC made through `useMutation`, oldest first, as `PendingCall { id, input, startedAt, status: 'pending' | 'done' | 'failed', slow, output?, error? }`. `slow` turns true after 1 s without an answer; a returned Result failure and a rejected call both count as `failed` (the usual toasts still appear). Done calls are kept for 60 s, failed ones until reload (at most 50 per RPC); `call()` is not tracked. Cached query data is never changed, so the component decides what to show, for example a sent message until the server's own data has it (the chat widget, `plugins/chat/src/pending.ts`). Overlay clients don't have it.
- **Query for what _is_, `useEvent` for what _happened_:** displayed state comes from a query; `useEvent` is for sounds, animations, alerts and toasts.
- **Hook rules:** `api.x.y.useQuery()` and the other handle methods are hooks. ESLint can't check member-chain calls, so never call them conditionally or in loops.

| Export                                                                  | Purpose                                                                                                                                                              |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createPluginClient(contract, { dependencies?, queries?, mutations? })` | The panel client described above.                                                                                                                                    |
| `createOverlayClient(contract, name, { queries?, mutations? })`         | The same for an overlay: only the events and RPCs its declaration lists; mutations have no `usePending` (`OverlayMutationHandle`).                                   |
| `QueryRpcName<All, Names>`, `MutationRpcName<All, Names>`               | The names in `Names` whose RPC is a query, or a mutation.                                                                                                            |
| `defineOverlay(contract, name, { component })`                          | Default export of `src/overlays/<name>.tsx`; the component gets `{ config }` (`OverlayProps`).                                                                       |
| `OverlayConfig<typeof contract, 'name'>`                                | The parsed config type of an overlay (defaults applied).                                                                                                             |
| `rpcQueryKey(name, input)`                                              | The TanStack key of an RPC query: `['petalbot', 'rpc', name, input]`.                                                                                                |
| `ConnectionProvider`                                                    | Provides only the connection (the overlay host uses it); `PetalProvider` includes it.                                                                                |
| `usePlugins()`, `usePlugin(id)`, `usePluginsLoaded()`, `usePluginsFailed()` | Live `PluginInfo` of every plugin; whether the list has loaded, and whether the last load failed (retry with `useConnection().refreshPlugins()`).                                                                                                                                   |
| `useUser()`                                                             | `{ id, name, role }` of the logged-in user.                                                                                                                          |
| `usePermission(name)`                                                   | Whether the user may do what a declared permission (`commands.editCommands`) covers: always for owners, for mods once granted (false while loading). Live. Hide or disable what it guards; the server checks again. |
| `usePermissionsLoaded()` | False for mods while the grants are still loading (always true for owners). Show a read-only note ("Only the owner can ...") only once it is true, so it doesn't flash. Grants are fetched again when a plugin starts. |
| `usePermissionGrants()` | Live map of what owners grant to mods, by full permission name (undefined while loading). For pages that show permissions; elsewhere use `usePermission`. |
| `useConnectionStatus()`                                                 | `'connecting' \| 'open' \| 'reconnecting' \| 'ended'`.                                                                                                               |
| `useConnection().state`                                                 | `ReadonlyStore` of `{ status, plugins, pluginsLoaded, problems }` for `useStore` or `subscribe`.                                                                     |
| `useConnection().streamFlows(listener)`                                 | Panel only (core pages): `FlowsMessage` (`flows.run` with a `FlowRunSummary`, `flows.changed`) while someone listens; re-enabled after reconnects. Returns the unsubscribe. |
| `useApi()`                                                              | JSON over HTTP (`get/post/put/patch/delete`, results are `unknown`), e.g. for `/api/p/<id>/...` routes.                                                                |
| `toast(input)`, `useToast()`                                            | `toast({ title, description?, tone?: 'info' \| 'success' \| 'warning' \| 'danger', durationMs? })`, also outside components. `useToast()` returns the same function. |
| `ClientError`, `ApiError`                                               | Error classes (`code`, `message`; `ApiError` also `status`, `plugins`, `issues`).                                                                                    |

Clients decode event payloads and RPC results with the contract schemas (codecs, see plugin-api.md, section Data that reaches the browser). `useUser()`, `useApi()` and `usePlugins()` exist only in the panel; overlays have no user session.

## Widgets and settings

```tsx
function ValueWidget({ config, instanceId }: WidgetProps<typeof variablesContract, 'value'>) {
  const values = api.core.variableValues.useQuery({ ids: [config.variable] });
  ...
}
function HelloSettings({ values, save }: SettingsFormProps<typeof helloContract>) { ... }
```

| Type                          | Meaning                                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WidgetProps<C, Id>`          | `{ config, instanceId }`. `config` is parsed with the contract's widget schema (defaults applied; `{}` without config). The same widget can be placed several times; each instance has its own id and config. |
| `WidgetConfigureProps<C, Id>` | Props of a widget's own `configure` form: `{ config, save, cancel }`. `config` is undefined for a new or no longer valid instance; `save` validates against the schema.                                       |
| `SettingsFormProps<C>`        | Props of a custom settings form: `values` (parsed), `schema` (JSON Schema), `save(patch)`.                                                                                                                    |
| `OverlayProps<Config>`        | `{ config, instanceId, preview }` of an overlay component. `preview` is true in the overlay manager's preview, not in OBS: show the overlay as it looks when shown.                                          |
| `OverlayConfigureProps<C, N>` | Props of an overlay's own configure form (`definePanel(contract, { overlays: { <name>: { configure } } })`), a controlled form: `{ value, onChange, issues, disabled, instanceId }`. `value` is the draft (the config's input type), undefined while the stored config doesn't parse (show an empty state; the first edit emits a whole value); `issues` are the draft's issues against the schema; the page owns Save (one PATCH with the name), Discard and the leave guard. UI SDK 3.0.0 replaced `{ config, save }`. |

- **Dashboard behavior:**
  - A widget whose config has a required field without a default opens its configure form when it's added.
  - A stored config that no longer parses (the plugin changed its schema) shows "Needs configuration" with a Configure button. The component is never called with an invalid config.
  - Frames are titled by the label of the config's first `choice()` field ("Deaths"). The label comes from the choice RPC; a value it no longer lists shows "<Widget> (deleted)".
- **Pages:** `PanelPage` is `{ path, title, icon?, group?, minRole?, component? }` (`component`
  is required unless the page has `tabs`). `group: PageGroup`
  (`'stream' | 'chat' | 'viewers' | 'automation' | 'misc' | 'system'`; `PAGE_GROUPS` lists them in
  sidebar order) places the page in the sidebar; without it the page shows under Miscellaneous,
  and pages of dev-only plugins always show under Developer. The panel renders the page header
  (title, pin star, settings gear); actions go in with `PageActions`.
- **Page tabs:** instead of `component`, a page may have `tabs: PanelTab[]` (at least two,
  `{ path, title, component }`, `path` one URL segment). The panel renders `Tabs` under the page
  header; each tab lives at `/p/<id>/<page>/<tab>`, and the bare page URL shows the first tab.
  The page is one sidebar entry and one pin; the sidebar filter also finds it by its tab titles.
  Switching tabs asks first while something on the page is unsaved. `PageActions` belong to the
  tab that renders them. Put the live view first (Currencies: Balances, Setup).
- **Redirects:** `redirects: { '<old page path>': '<new page path or /panel/path>' }` sends old
  URLs (and pins) of moved pages to their new place, e.g. `{ balances: 'currencies/balances' }`
  or `{ accounts: '/admin/accounts' }`. They work while the plugin's bundle is known this session,
  and keep the old URL's query and fragment. A relative target must name a page or `page/tab` of
  the plugin and must not be a redirect itself; otherwise the bundle is rejected.
- **Accounts (platform plugins):** `accounts: Component` (no props) is the plugin's section on
  System > Accounts, rendered inside a surface titled with the plugin's name; it renders
  `SurfaceSection`s. The plugin's `package.json` also sets `"petalbot": { "accounts": true }`
  (`PluginInfo.accounts`), so the page lists the platform while it is stopped. Platforms have no
  settings gear and their System > Settings entry only links to Accounts.
- **Generated forms:** `choice()` fields render as a select filled by the named RPC, in settings, widget config and overlay config alike. A stored value the RPC no longer lists stays visible as "Unknown: <value>". In generated settings forms, `.meta({ unit: 's' })` on a number puts the unit after its box (keep it out of the title).
- **Fakes in tests:** `PluginInfo.accounts` (boolean) and `PanelDefinition.redirects` (an object, `{}` for none) are required fields; a hand-written `PluginInfo` or panel definition needs them.

## State

| Export                                | Purpose                                                                                                                                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createStore(initial, { name? })`     | Client state at module scope: `get()`, `set(partial \| updater)` (merges one level), `subscribe(listener)`, `reset()`. `name` shows the store in the Redux DevTools extension in dev builds. |
| `useStore(store, selector, shallow?)` | Reads `selector(state)` and re-renders only when it changes. Pass `shallow` when the selector builds a new object or array.                                                                  |
| `Store<T>`, `ReadonlyStore<T>`        | Store types. Read-only stores (e.g. `connection.state`) have no `set` or `reset`.                                                                                                            |

Keep only UI state in stores: drafts, filters, a selection shared by a widget and a page. Data the
server owns (values, queues, recent events) belongs in the plugin's server code and reaches the
panel through a live query (`useQuery`, see Client above). Never mutate state; `set` replaces it. A plugin
reload starts with fresh stores.

## Components

UI SDK 2.0.0 removed `Badge` and its `Tone` type: use `Tag` for a category and `Status` for a state
worth noticing. Only the Rose and Light color schemes remain.

| Component           | Props (besides the usual HTML ones)                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| `Button`            | `variant: 'primary' \| 'secondary' \| 'tertiary' \| 'ghost' \| 'danger'` (primary: the next step, one per view; tertiary: the page's main action next to a save scope), `size: 'md' \| 'sm'`, `icon`, `loading`, `loadingDelay` (ms before the spinner shows; disabled at once), `feedback: 'subtle' \| 'bounce'` (bounce for repeated, additive quick actions whose result shows a moment later) |
| `ButtonLink`        | `Button`'s `variant` (no `danger`), `size` and `icon`, plus `<a>` props, `asChild?`: a link that looks like a button, for actions that go somewhere (another page, a top-level navigation such as an OAuth login) instead of acting on this one. A plain `href` works in plugin code (the panel navigates in-app); the host wraps its router's link with `asChild` (the child becomes the link, the icon goes before its content). A link can't be disabled: show a disabled `Button` while it can't be followed |
| `IconButton`        | `label` (required, accessible name), `icon`, `variant`, `size`, `feedback`                                      |
| `ConfirmButton`     | `Button` props plus `confirmLabel`, `onConfirm`, `armedMs` (default 3000): a second click confirms; arming is announced to screen readers and `confirmLabel` replaces an `aria-label` while armed; for quick, recoverable actions. Use `ConfirmDialog` for permanent ones |
| `Card`              | `title`, `actions`, `children`: a surface for widgets and sections                                  |
| `Tag`               | children, `variant?: 'outline'`: a neutral grey label for a category (Dev only, Default); never a state. `outline` marks something that differs from its default ("Custom", a flow step's "continue on fail") |
| `Status`            | `tone: 'danger' \| 'warning' \| 'live' \| 'ok' \| 'off'`, children: icon and text; mark exceptions only, never the normal state (`ok`: a healthy connection where people troubleshoot it) |
| `StatusDot`         | `tone`, `label`, `pulse`: the top bar's health dot only; use `Status` elsewhere                    |
| `Surface`           | `title`, `info?` (a toggletip after the title, outside the `h2`), `infoLabel?` (its button's name; default "About <title>"), `actions`, `save?: { dirty, saving?, blocked?, onSave: () => Promise<boolean>, onDiscard, saveLabel?, onDone? }`, children: one record or one save scope (a named `region`, title as `h2`, `actions` at the end of the header). With `save`, a footer that stays at the bottom of the screen: a disabled Save while clean (with `onDone`, for pages that leave an edit mode: "No changes" and a Done button before it); "Unsaved changes", Discard and a primary Save while dirty; the `blocked` reason and a disabled Save while a field is invalid. It is not a form: Enter in a field doesn't save. A dirty surface guards leaving (see Unsaved changes) |
| `SaveFooter`        | `save: SaveState` (as `Surface`'s `save`), `guardLeave?` (default true): the save footer on its own, for a page whose save scope is not a `Surface` (the flow editor). It sticks to the bottom of the screen like a surface's. `guardLeave={false}` leaves guarding to the page (its own leave dialog) instead of `useUnsavedChanges` |
| `SurfaceSection`    | `title?` (`h3`, title case as given), `info?` (a toggletip after the heading), `actions?`, children: a part of a surface, separated by a line and padded. Put a surface's content in sections; content placed directly in a `Surface` (a `Notification`, a `Table`) keeps its own box |
| `Field`             | `label`, `help`, `error`, `info` (a toggletip after the label, "About <label>"), `reset?: { changed, onReset? }` (for values with a declared default: a "Custom" tag while `changed`, and with `onReset` a "Reset to default" button that moves focus to the control; read-only views pass `changed` only); wires the `Input`/`Textarea`/`Select` inside it |
| `ResetToDefault`    | `changed`, `onReset?`: the same "Custom" tag and reset button for a value that isn't a `Field` (e.g. a closed text line) |
| `Toggletip`         | `label` (accessible name, "About Cooldown"), children: an (i) button that opens a few sentences on click, tap or keyboard; Escape closes it. For rules and concepts; tooltips only name things |
| `Input`             | native props plus `prefix` (fixed text before the value, "!") and `unit` (after it, "s"; also read out with the field), both inside the box |
| `NumberInput`       | `Input` props without `type` plus `value: number \| undefined` (NaN: the text isn't a number), `onChange(value)`, `empty?` (the value an empty box stands for, e.g. 0), `blankWhen?` (shows this value as an empty box, e.g. 0 with the placeholder "No cap"): a number box that keeps what was typed ("-" or "1." on the way, "12a" as NaN, so the field can say "Enter a number" and Save waits); no stepper arrows, ArrowUp/ArrowDown step by 1; `steppers` adds -1/+1 buttons beside the box (quick counter changes, e.g. a variable's Edit popover). `parseNumber(text)` reads text the same way (undefined for nothing, NaN for not a number) |
| `Textarea`          | native props; `rows={1}` starts one line tall and grows with its text |
| `TagInput`          | `values`, `onChange`, `prefix?`, `placeholder?`, `disabled?` (values only, no remove buttons or input), `words?` (single words: a space ends a value too), `aria-label?`/`aria-invalid?`/`aria-describedby?` (outside a `Field`): short values as chips; Enter, a comma or leaving the field adds, Backspace in the empty field removes the last one, a paste with commas or line breaks adds every part (it replaces the selected part of what was typed). Entries are trimmed, a leading `prefix` is stripped, empty ones and case-insensitive duplicates are dropped |
| `ListEditor`        | `values`, `onChange`, `placeholder?`, `addLabel?` (default "Add"), `disabled?` (rows only, no remove buttons or add row): longer values (that may contain commas), one row each with a remove button; Enter or Add adds, a multi-line paste adds every line (it replaces the selected part of what was typed). Same clean-up as `TagInput` |
| `SegmentedControl`  | `label`, `options: { value, label }[]`, `value`, `onChange`, `disabled?`: a choice between two to four short options, all visible (a `group` of pressed buttons) |
| `Tabs`              | `label` (names the tab list), `value`, `onChange`, `tabs: { value, label, content }[]`: switches between views of one page's content ("Global" / "Per viewer"); arrow keys move between tabs and select them, only the active panel is mounted, the row scrolls sideways inside itself when narrow. To change a value or a form, use a `SegmentedControl` |
| `Select`            | `options: { value, label, group?, disabled? }[]` + native props (`group` -> `<optgroup>`; a disabled option says why in its label)                                                    |
| `SelectButton`      | button props; children show the current choice: a button that looks like a `Select` (box, chevron) for choices picked from a menu of their own, e.g. as a `SearchMenu` trigger with `current`. Inside a `Field` it is the field's control; give it an `aria-label` naming the choice too ("Starts when: Chat message") |
| `Checkbox`          | `label`, `checked`, `onCheckedChange`, `disabled?`, `aria-invalid?`, `aria-describedby?` (for a problem shown next to it) |
| `Switch`            | `label`, `checked`, `onCheckedChange`                                                               |
| `Dialog`            | `open`, `onOpenChange`, `title`, `description`, `footer`, `onCloseAutoFocus?(event)` (runs when the closed dialog returns the focus; `preventDefault()` and focus another element to send it elsewhere) |
| `ConfirmDialog`     | `title`, `message`, `confirmLabel`, `tone`, `busy`, `requireText`, `onConfirm`, `onCancel`          |
| `Menu`              | `label`, `items: { label, onSelect?, tone?, disabled?, icon?, hint?, items?, checked?, note? }[]`, `trigger?`, `onCloseAutoFocus?` (preventDefault when an item opened a popover at the trigger, so the returning focus doesn't close it). `hint` is a short line under the label; a disabled item says why with it (no tooltip-only reasons). `items` makes the item open a submenu (one level; its `onSelect` isn't called), `checked` makes it a checkable item (`onSelect` toggles it), `note` is muted text at the row end that isn't part of the item's name (the current choice "Stop the flow", or a type "yes/no") |
| `Popover`           | `trigger` (optional with `anchor`), `anchor?` (a ref to anything with `getBoundingClientRect`: it opens there), `side?: 'bottom'` (for popovers that hold a form: below, above when there's no room below, at full width on phones), `label`, `align`, `open` + `onOpenChange` (controlled when given), `onOpenAutoFocus` / `onCloseAutoFocus` (`preventDefault` to focus elsewhere), `className?` (on the floating content)                                                                       |
| `EditPopover`       | `label`, `trigger`, `align?`, `watch?: { value, show, onUse?, useLabel? }`, `onOpen?(opened)`, `invalid?`, `submitLabel?` ("Save"), `failureTitle`, `onSubmit(opened) => Promise<string \| null>`, children (the fields): the read-first edit popover. It owns the form (Enter submits once, an outer form isn't submitted), Cancel and the submit button (primary, last), the busy lock (it can't be closed while `onSubmit` runs) and the failure line (`onSubmit` resolves a failure text to stay open, `null` to close). `onOpen` runs on every open with `watch.value`, to reset the draft. When `watch.value` moves while it is open, it says "Changed to X meanwhile"; with `onUse` it offers "Use X", which calls it and makes X the opened value passed to `onSubmit` (e.g. an expected value the server checks); `useLabel` renames that button when the draft should stay ("Keep 8": the new value was seen, the typed one is kept). It focuses the first text box on open |
| `ValueEditPopover`  | `type: 'number' \| 'text' \| 'yesno'`, `value` (live), `label`, `trigger`, `write(value) => Promise<string \| null>`, `show?(value)`, `align?`: the edit popover of a read-first yes/no, number or text value, built on `EditPopover` ("Change <label>"). It starts from `value` on every open, numbers get the -1/+1 steppers and "Enter a number", yes/no a segmented control; when `value` moves while it is open it says "Changed to X meanwhile" with "Use X". `write` stores the value and resolves `null` (closes) or a failure text (stays open, "Saving the value failed"). The page shows the value itself. |
| `SettingValue`      | `contract`, `name` (a top-level string setting of the contract, `StringSettingKey<C>`), `label`, `check?(value) => string \| null`: a platform's own setting as a read-first row (the value in monospace, as credentials and IDs are, "Not set" when empty) with Edit (Set when empty) in an `EditPopover`. `check` runs as typed (its message by the field, also on Enter before any typing; Enter waits); the write is a PATCH of that one key through the core's settings endpoint, and server validation shows as the popover's failure. Owners only: it renders nothing (and requests nothing) for mods |
| `SecretValue`       | `contract`, `name` (a user-settable secret, `UserSecretName<C>`), `label`: "Set" / "Not set", Set or Replace in a popover with a password box (an empty or blank value is refused, with the message by the field once Enter is pressed), and Clear... in the row's "..." menu (asks first). The value goes from the box straight to the core's secrets endpoint: no prop or callback ever receives it. Owners only, like `SettingValue` |
| `CopyValue`         | `label`, `value`: a monospace value with Copy (a copy icon; "Copied the <label>", or "Copying failed" when the clipboard is refused), e.g. a redirect URL. The three rows share one layout (label, value, actions) that stacks on narrow widths |
| `Banner`            | `tone`, `action`: a page-wide state at the top of the page, with a tone icon                       |
| `Notification`      | `tone: 'info' \| 'warning' \| 'danger'`, `title?`, children, `action?`: a problem tied to a form or section, shown inside it (`role="alert"` for danger, `status` otherwise) |
| `LoadFailed`        | `what` ("commands"), `onRetry?`: "Couldn't load <what>." with Try again; the failed-load state (not an empty state) |
| `Table`             | `label` (names the scrolling region), children (`thead`, `tbody`): the one table style; a wide table scrolls inside itself and is then a tab stop, so keyboards can scroll it (a table that fits has none). Mark number cells `data-numeric` (right, tabular figures) and row action cells `data-actions` (right, as narrow as they fit) |
| `SortHeader`        | `label` (also the button's accessible name), `sortKey`, `sort`, `onSort(key)`, `numeric?`: a sortable column header (`th`) for `Table`. A button with the label and, on the active column, an arrow for the direction; `aria-sort` on the `th`. Pair it with `useSort`. Mark a rank or position column (a natural ranking, e.g. balances) `data-gutter` on its `th` and `td`s: muted, normal weight, right-aligned, as narrow as it fits; it isn't sortable |
| `useSort`           | `useSort(initial, first)` -> `{ sort: { key, dir }, toggle(key) }`: a table's sort, not kept between visits. `toggle` sorts by a new column in its first direction (`first[key]`: text `asc`, numbers and times `desc`) and reverses the active one. Paged lists pass `sort` to their query (the server sorts) and start again at the first page |
| `sortRows`          | `sortRows(rows, value, dir)`: sorts a fully loaded list (a new array, stable). Text naturally and case-insensitively ("Viewer2" before "Viewer10"), numbers numerically, mixed columns grouped by kind (ascending: numbers, yes/no, text; descending reverses the groups too); missing values (`null`, `undefined`) last in both directions |
| `Time`              | `at` (ms), `format: 'when' \| 'diagnostic'`: a `<time>` with the exact date and time as its title. `when`: "just now" (within a minute either way), "5 min ago", "3 h ago", ahead "in 5 min", "in 3 h", then "18 Nov, 21:14" (with the year when it isn't this year). `diagnostic` (logs, events): "11:32:05.120", with the date when it isn't today and the year when it isn't this year. `formatWhen`, `formatExact`, `formatDiagnostic` give the same texts |
| `Spinner`           | `size`, `label` (`null` hides it from screen readers)                                               |
| `EmptyState`        | `title`, `action`                                                                                   |
| `Numeric`           | tabular figures for numbers and timers                                                              |
| `ListDetail`        | `list`, `detail`, `showDetail`, `backLabel`, `onBack`, `focusRequest?` (change it, e.g. a counter, after creating, deleting or closing something: the focus moves to the detail's heading once it shows): the list/detail page layout. Wide: list left, detail right. When the page area is narrower than 720 px (a container query, so the sidebar counts), they are separate screens: the detail replaces the list while `showDetail`, with a back link (`backLabel`) above it; focus moves to the detail's first heading, and back to the selected list row after `onBack`. Wrap `onBack` in the page's leave guard. `grow?: 'detail' \| 'list'` picks the column that takes the spare width: the detail (default, a list of names beside an editor) or the list (a wide table beside a detail column of 300-380 px). `detail={null}` drops the detail column for a view with nothing to select: the list takes the whole width at every size and stays mounted |
| `FilterInput`       | `label` (also the placeholder, e.g. "Filter flows"), `value`, `onChange(value)`: the filter box of lists and tables (search icon, clear button, Escape clears); `SelectionList` uses it. Pair it with an `EmptyState` titled "No matches" when nothing fits |
| `SelectionList`     | `label`, `filterLabel`, `groups: { label?, items: { id, label, keywords?, hint?, badge?, status?, disabled? }[] }[]`, `selected`, `onSelect` or `renderLink`: the "pick on the left, edit on the right" list with a filter bar (matches labels, keywords and group labels; Escape clears); `status.tone`: `ok` shows nothing, `idle` its label as muted text, `warning`/`danger` a `Status` |
| `PillField`         | `label`, `value`, `onChange`, `groups`, `display?`, `insertAs?`, `samples`, `types?`, `rows?` (minimum lines; `1` = one line, Enter types nothing), `placeholder?`, `strict?`, `readOnly?`, `stop?: { value, onChange }`, `side?: 'bottom'`, `autoFocus?`: a text box (CodeMirror) whose `{...}` values read as pills named by their breadcrumb ("Command > User", with their formats: "as hugs, uppercase"), with "Insert value" and a live preview rendered by the server (`TEMPLATE_PREVIEWS` is its query key; invalidate it when values change). The document is the stored template: pills store ids and shortcuts, `{{`/`}}` read as one brace, copy puts the stored text on the clipboard and a pasted `{user}` becomes a pill. Typing `{` opens the value picker (`{` again in its empty search types a brace); `}` types a brace. Backspace/Delete next to a pill selects it, the next press removes it. Clicking a pill (or Enter on a selected one) opens its `ValuePopover`; inserting a value with inputs (or a function) opens it by itself once. Put it in a `Field` for a visible header and help; the field's label then names it, otherwise `label` is its accessible name. `strict` names values `groups` doesn't offer as an error ("Unknown value {minimum}. Values: word, min.") and draws their pills in the danger style; check `unknownValues(template, groups)` before saving. `stop` offers "Stop the flow" in the popover while the text is one value. `readOnly`: no "Insert value", pills open nothing. Pills show inputs set to something other than their start muted after the crumbs ("Viewers > Balance of Dewdrops"; choice ids named through `useChoiceLabel(groups)`), then their formats (`pillNotes(label)`; a `plural` reads "as word hugs", a `count` "as hugs"). The picker and the popover open below the field: it scrolls up just enough first when there isn't room and scrolling can make it; otherwise they open above (`makeRoomBelow(element)`). The popover's "With a word" row has a "With separators" checkbox (`count 'hug' 'hugs' 'separated'`); functions and `now` have no If missing. The picker ends with `FUNCTION_VALUES` ("Functions": Random number, Pick one), whose popovers edit their range or texts. Replaces `TemplateField` (removed in 4.0.0). Its caret starts at the end, so focusing it from outside continues the text |
| `PillText`          | `text`, `groups`, `display?`, `className?`: a stored template shown read-only with its values as pills, for summaries and "Default:" lines (the pills are plain: no pointer of their own, no path tooltip); `pillPlainText(text, groups, display?)` gives the same as plain text ("Hi Command > User") for placeholders and titles |
| `ValuePopover`      | `source`, `onChange(source)`, `onRemove`, `groups`, `display?`, `samples`, `type` (what "Change value..." offers), `missing: MissingChoices`, `open` + `onOpenChange`, `anchor?` or `trigger?`, `side?`, `initialFocus?: 'add-format' \| 'inputs'`, `onIncludeNumber?`, `onCloseAutoFocus?`: everything about one value, changes applied at once. A header (the pill, its type, a toggletip with its description and path); **Of**/**Inputs** (a value's inputs, "Needs viewer" while a required one is empty); **Show As** for a value in a text (`missing.kind: 'text'`): the sample, then the chain of formats, each with its words (`count`/`plural`: One, Many), its result so far and a "..." menu (Move up, Move down, Remove), "Add format" (the formats that fit the end of the chain, each with its result) and "Include the number" in a "Word for the count" row when `onIncludeNumber` is set; **If missing**: "Stop the flow" (`missing.stop`; disabled unless the text is just this value), "Leave empty", "Use:" with a text (the fallback). For a setting (`missing.kind: 'setting'`): "Stop the flow" and, when `optional`, "Leave empty". Footer: Remove, Change value... (the picker in its place; the new value keeps the fallback and the formats that still fit) |
| `PageActions`       | children: the page's own actions, shown in the panel's page header after the title, the pin star and the settings gear (a portal; renders nothing outside a panel page). In `renderPluginUi` they render into a `banner` named "Page actions" |
| `MoreOptions`       | `label` (default "More options"), `defaultOpen`: folds settings most people never change below the ones they do (a native `<details>`) |
| `ExpandChevron`     | `open`: the expansion indicator for anything that folds open (left when closed, down when open), at the end of its row |
| `ValuePicker`       | `groups: ValueGroup[]`, `type` (a `FlowType` to assign to, or a test), `display`, `onPick(expr, format?)`, `trigger`, `formats`, `label` (the popover's name, default "Values"), `searchLabel` (the search box's name, default "Search values"), `onCloseAutoFocus` (e.g. back into the box a value was inserted into), `open` + `onOpenChange` (controlled), `anchor?`/`side?` (as `Popover`; `trigger` is optional with `anchor`), `askInputs` (default true; false picks a value with inputs at once, its inputs as they start, for the value popover to set), `onBrace?` (typing `{` into the empty search closes it and calls this): the searchable value tree, by label and grouped by task. Rows show a `ValueNode`'s `label` (else its `key`) and its type muted (`typeName` instead of it, `typeNote` before it: "per viewer, number"); objects fold open with a chevron at the row end, guide lines show the nesting. A group's `hint` shows muted after its heading ("trigger"); its `crumb` starts a picked value's breadcrumb (`breadcrumb(groups, expr)`: "Chat message > User > Display name"); `ValueGroup.note` and `ValueNode.note` are removed (4.0.0). **Search** matches every word of the query in a row's labels (with its parents'), `description` or group label; the groups then collapse into one list named by breadcrumb, the group at each row's end. **Keyboard** (the search box is a combobox over a listbox): ArrowDown/ArrowUp move the highlight (it starts on the first row whenever the query changes), Enter picks (a parent that doesn't fit folds open instead), ArrowRight/ArrowLeft fold the highlighted row open or shut (ArrowLeft on a shut row goes to its parent), Escape closes; the highlighted row's description and path show at the bottom. With `formats` (the Components markup editor; pill fields set formats in the value popover), rows whose type has formats get a Format button (`count` and `plural` ask for their two words). A `ValueNode` with `inputs: ValueInput[]` (`name`, `label`, `type`, `optional`, `initial`) opens an input step first (click or Enter; headed by the node's `label`, else `display(expr)`): one row per input, filled with the flow's values of that type grouped by their `ValueGroup` (a node's `shortcutFor` hides the path it stands for, so `user` shows once) or the input's choices (stored by the choice's value; a stored label still shows as chosen); Insert adds the inputs that differ from `initial` as arguments, and Back from its Format step keeps them. `filterTree`, `findNode(groups, expr)`, `fitsType`, `typeLabel`, `nodeLabel`, `unknownValues` come with it, the pill helpers (`textRanges(text)`/`valueRanges(text)`: where the values and escaped braces are; `onlyValue(text)`: the source when the text is exactly one value; `pillLabel(source, groups, display?)`: crumbs, formats note, known, valid; `baseExpr(source)`; `valueSample(samples, source)`/`typeExample(type)`; `includeNumber(text, at)`: `{x} {x | plural 'a' 'b'}` as one `{x | count 'a' 'b'}`; `FORMAT_LABELS`: the formats' names, "With separators", "Duration", "With a word" (`count`), "Word for the count" (`plural`), "Uppercase", "Lowercase", "Date", "Date and time", "Relative"), and the pure pieces it is built on: `matchesQuery(query, texts)`, `searchValues(groups, fits, query)` (placed nodes: node, group, trail of labels), `breadcrumb(groups, expr)`, `visibleRows(groups, fits, query, expanded)` (the heading and value rows the list shows), `moveHighlight(ids, current, delta)` |
| `SearchMenu`        | `trigger?`, `anchor?` (opens at this element instead of a trigger), `open?`/`onOpenChange?` (controlled, e.g. opened from a `Menu` item), `label` (the popover's name, "Add step"), `searchLabel` ("Search steps"), `groups: { id, label, icon?, entries: { id, label, description?, hint? }[] }[]` (`hint` shows muted at the row end), `onPick(entry, group)`, `align?`, `current?` (the chosen entry's id: the menu opens highlighting it, for select-like pickers), `onCloseAutoFocus?` (preventDefault to put the focus elsewhere after a pick): a searchable menu of entries grouped by task (the flow editor's step and trigger menus). Empty groups are left out; a group's 16 px `icon` sits before its heading. Search and keyboard as in `ValuePicker` (every query word in the label, description or group label; flat while searching with the group at the row end; ArrowUp/ArrowDown, Enter picks, Escape closes); picking closes it and clears the search. Use it instead of `Menu` when there are more entries than fit at a glance |

### Icons

`icons` from `@petalbot/ui-sdk` are Material Symbols (Sharp style, outlined), 16 px by default.
Pass one to any `icon` prop (`<Button icon={icons.Add}>`) or render it (`<icons.Add aria-hidden />`,
`size` to change it). Each is an `IconComponent`; the SVG is decorative (`aria-hidden` when given,
`focusable="false"`), so icon-only buttons keep their own accessible name. Developer > Gallery's
Icons section lists them all. The basic shapes `Triangle`, `Circle`, `Square`, `CircleDot` and
`Dot` are the flow editor's block markers (the trigger's triangle turned 180 degrees, the If's square
turned 45 degrees). Plugins can't add icons; in the PetalBot repository, an icon is
added with a line in `packages/ui-sdk/src/icons/manifest.ts` (our name -> the Material file name)
plus `pnpm icons`, which regenerates `packages/ui-sdk/src/icons/icons.generated.ts` (a test fails
while it is stale).

### Unsaved changes

`useUnsavedChanges(dirty, save?)` registers a component's unsaved changes while it is mounted and
returns `{ leave(go) }`: `leave` runs `go` at once when this component has no changes, otherwise it
asks first. The dialog offers Keep editing, Discard and, while every dirty part on the page passed
a `save` (`() => Promise<boolean>`, true once stored), Save: it saves, then goes on; a failed save
closes the dialog and stays (the save shows its own error). Leave `save` out while saving isn't
possible (an invalid field): the dialog then asks "Discard unsaved changes?". `go` receives how it
went: `'clean'`, `'saved'` or `'discarded'`. Keep editing puts the focus back on the link, tab or
button that started the question (for a tab that wasn't selected, the selected tab of its list,
since focusing a tab selects it). A `Surface` with `save` calls it for you (its
`onSave` returns `Promise<boolean>`; it passes no `save` while `blocked`). `useLeave()` gives a
page the same `leave(go)` for in-page switches (a list next to an editor): it asks when anything on
the page is dirty and registers nothing itself.
While anything on the page is dirty, the panel asks the same before a navigation to another page
and the browser asks before a reload or closing the tab. A component that unmounts (its record was
deleted elsewhere) stops counting. Outside the panel (plain tests) nothing is tracked and `leave`
runs `go` at once; `renderPluginUi` provides the guard like the panel does.

Every button dips slightly while pressed. Use `feedback="bounce"` only where a click's result isn't visible at once (it plays in full on every click); a spinner (`loading`, with `loadingDelay` for usually-fast actions) shows progress. No motion under reduced-motion settings.

## Tokens

Panel code styles with these CSS variables only; every color scheme and both densities define them.
Overlays use the stream theme's tokens instead (below).

The panel uses Figtree (`--pb-font-family`, and `--pb-font-family-display` for the wordmark and large
text). The overlay host loads only fonts (`@petalbot/ui-sdk/fonts.css`): Nunito Sans (the built-in
stream theme uses it, with optical baseline correction) and Figtree, so a stream theme can pick either.
Use tabular figures (`Numeric`, or `font-variant-numeric: tabular-nums`) for values that change while
people watch: clocks, timers, counters, amounts.

- Colors:
  - tones: `--pb-surface-1` (shell: top bar and sidebar, darkest), `--pb-bg` (page and inputs),
    `--pb-surface-2` (surfaces, menus, dialogs; lightest), `--pb-surface-3` (same as the page tone, kept for
    existing code), `--pb-raised` (one step above a surface: tags, a selected segment), `--pb-border`
  - text: `--pb-text`, `--pb-text-muted`
  - accent: `--pb-accent`, `--pb-accent-fg`, `--pb-accent-text` (accent as text color), `--pb-brand`; all are plain colors
  - status and focus: `--pb-success`, `--pb-warning`, `--pb-danger`, `--pb-danger-fg`, `--pb-focus-ring`, `--pb-backdrop`
- Size: `--pb-font-size`, `-sm`, `-lg`, `-xl`, `--pb-line-height`, `--pb-space-1` ... `--pb-space-5`,
  `--pb-row-pad-y`, `--pb-row-pad-x`, `--pb-row-gap`, `--pb-control-height`
- Fixed: `--pb-radius-lg`, `--pb-radius-md`, `--pb-radius-sm` (all `0`: the panel is square; only circles
  such as status dots and switches stay round), `--pb-font-family` and `--pb-font-family-display` (Figtree),
  `--pb-font-weight-regular|medium|bold`,
  `--pb-transition`

Schemes: Rose (dark) and Light. Densities: Comfortable (default), Compact. Each user picks the mode
(follow the system, dark, light) and the density in the user menu.

### Overlay tokens (stream theme)

Overlays don't get the `--pb-*` tokens, nor the styling of UI SDK components. The overlay host sets
the stream theme's tokens on the page instead: the owner defines themes in Stream > Stream themes
(one is active; an overlay can pin another and override single tokens). Every theme has this fixed
set; owners may add their own tokens (`--theme-<name>`), which built-in overlays never rely on.

- Colors: `--theme-text`, `--theme-text-muted`, `--theme-surface`, `--theme-accent`,
  `--theme-on-accent` (text on the accent), `--theme-success`, `--theme-warning`, `--theme-danger`
- Fonts: `--theme-font-body`, `--theme-font-display` (font families), `--theme-weight-regular|medium|bold`,
  `--theme-line-height`
- Sizes: `--theme-size-sm`, `--theme-size`, `--theme-size-lg`, `--theme-size-xl`
- Spacing: `--theme-space-1` ... `--theme-space-5`
- Radius: `--theme-radius-sm`, `--theme-radius`, `--theme-radius-lg`

## Failure presentation

`sameValue(a, b)` compares JSON-like values ignoring the order of object keys; use it for dirty
checks (a server lists keys in its schema's order, a draft in the order they were typed).

`presentFailure(failure, ...presenters)` is a pure helper returning user-facing text: the first
presenter that returns a string wins, else the category fallback. `FailurePresenter<F extends
Failure>` is `(failure: F) => string | undefined`. A presenter may handle only useful contextual
cases and return `undefined` to fall through; an empty string is intentional. Exceptions from
presenters propagate. The helper never reads diagnostic `message`, logs, or emits a toast.

| Category         | Fallback                                            |
| ---------------- | --------------------------------------------------- |
| `unsupported`    | This action is not supported.                       |
| `forbidden`      | This action is not allowed.                         |
| `not-found`      | The requested item could not be found.              |
| `rate-limited`   | Too many requests. Please try again later.          |
| `platform-error` | The external service could not complete the action. |
| `custom`         | The action could not be completed.                  |

Declare presenters once per client, by failure code. `failures` accepts exactly the codes the
client's mutations return at the top level, and each presenter's parameter is that failure's
exact payload (`FailurePresenters<F>`). Codes are unique per contract (`defineContract` checks
it), so a code names one failure. Should two contracts of one client use a code for different
failures, the presenter receives their union.

```ts
export const api = createPluginClient(currencyContract, {
  failures: {
    // failure.error.name is typed; no annotation, no extra import.
    'currency-name-taken': (failure) => `There is a currency called ${failure.error.name} already.`,
  },
});
```

A mutation can override that with `presentFailure`, e.g. with text from props. Returning
`undefined` falls through to the client presenter, then to the category fallback:

```ts
const archive = api.currency.archive.useMutation({
  error: 'Could not archive',
  presentFailure: () => `${currency.name} no longer exists.`,
});
```

The option is typed to `Extract<Output, Failure>` and unavailable for scalar, ordinary object,
success-only or broadcast-record outputs. It only runs when an automatic `error` toast is
requested. Nested Results are handled explicitly by the caller. Function-form `error` receives
`{ message: presentationText }` for returned failures; rejected RPCs keep their `ClientError`.

`onMutate`, `onSuccess`, `onError` and `onSettled` retain TanStack's arguments, inferred rollback
context and awaited sequencing. `onSuccess` receives the original decoded Result, including any
diagnostics, even on failure; per-call callbacks behave the same way. This is independent of
whether toasts are enabled. There are no new automatic retries.
