# currency

Several currencies (points, petals, joke currencies for mods) with a balance per viewer, kept
safe: whole amounts that never go below 0, every change in one transaction and in the history.

## Pages

One sidebar entry, **Viewers > Currencies**, with two tabs: **Balances** (the live view, shown
first, `/p/currency/currencies/balances`) and **Setup** (`/p/currency/currencies/setup`). The old
Balances URL and its pins lead to the Balances tab.

- **Balances**: pick a currency; its balances, highest first, with a viewer filter,
  sortable columns (Viewer, the amount, Last change; the rank stays the place by amount),
  "Load more" and one line about the whole currency (viewers, total, earning). Selecting a
  viewer shows their balance with **Adjust...** (Add, Remove or Set to, with an optional reason;
  only with adjust rights; it says when the balance moved while it was open), the other
  currencies they hold and their history. While unclaimed balances exist, "Unclaimed (N)" lists
  them (sortable by name, amount and import time), each with Assign... and Delete.
  Without any currency it says so, with "Create a currency" (opens Setup's New currency dialog).
- **Setup**: every currency by group (archived ones last, the default tagged)
  with the selected one's settings; its "..." menu has Make default, Import..., Export, Archive,
  and on archived ones Restore and Delete.... "All currencies" holds how long history is kept and
  the logins that never earn while watching. Mods without "Edit and delete currencies" see it
  read-only.

## Currencies

Each currency has a name (unique ignoring case), a singular and plural label ("1 petal",
"5 petals"), an optional group, whether viewers may give it, whether mods may adjust balances,
and earn-while-watching settings. One currency is the default for chat commands; the first one
created becomes it.

Archive is the normal way to retire a currency: it disappears from chat, pickers and earning,
its balances and history stay, and restoring brings it back. Only an archived currency can be
deleted, which removes its balances and history.

## Balances and history

Balances are whole numbers from 0 up to 9007199254740991, per currency and viewer (platform +
user id, so a renamed viewer keeps theirs). Every change writes a history entry: who changed
it (panel user, viewer, flow, plugin), by how much, the balance after and an optional reason.
Earning while watching adds to one entry per viewer and show instead of one per minute.

History entries are kept for the retention period (default 1 year, Currencies > Setup > All currencies). Changes
people made (panel adjustments, `!points add/remove/set`) and imports are kept as long as the
currency exists.

### Unclaimed balances

An imported balance whose viewer can't be found by name is kept as an unclaimed balance (per
currency, platform and login). When a viewer with that login first chats, it moves to their
balance (history kind `claim`); a currency that is archived keeps it until it is restored. Mods
with adjust rights can assign one to a viewer on the same platform (its history entry keeps the
reason "Assigned from <login>") or delete it on the Balances page. Sums of one login are capped
at the largest balance.

## Flows and other plugins

| Member                                                | What it does                                                                                                                                                                                                                                  |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `currency.add` / `spend` / `set` / `transfer`         | Steps "Add to balance", "Spend from balance", "Set balance", "Transfer balance". Spend fails with `not-enough` (`balance`, `needed`); a balance past the maximum fails with `too-large`; an archived currency with `currency-archived`.       |
| `currency.balance`                                    | Value "Balance": a viewer's balance (0 when they have none); without a currency, the default one.                                                                                                                                             |
| `currency.top`                                        | Value "Top list": the viewers with the most, `limit` 1 to 100; without a currency, the default one.                                                                                                                                           |
| `currency.balanceChanged`                             | Trigger "Balance changed", filterable by currency: `user`, `before`, `after`, `delta`, `kind` (add, spend, set, transfer-in, transfer-out, watching, import, claim), `actor`. Sent after the change is stored; a transfer sends one per side. |
| `currency.currencies` / `currencyChoices` / `changed` | The list, the picker values and its change event.                                                                                                                                                                                             |

The page reads `currency.balances` and `currency.unclaimed` (mods and up): `search`, `limit`
(up to 500; "Load more" asks for a longer page), `sort` (`amount`, `name`, `updated` for
balances; `name`, `amount`, `imported` for unclaimed; default `amount`) and `dir` (`asc`/`desc`,
default: names A-Z, the rest highest/newest first). Each balance carries its `rank`, the place by
amount in the whole currency, whatever the filter or sort.

The steps aren't callable from browsers; the panel adjusts balances with `currency.adjust`,
which needs adjust rights for the currency (below). Its Set to sends the balance it was made
from as `expected`: when the balance moved meanwhile (a viewer earned), nothing changes and it
fails with `balance-changed` (`balance`: the current one), so a panel user never overwrites what
was earned while they typed.

## Earn while watching

Per currency: every viewer present gets N every M minutes (1 to 60) while at least one
connection of the show is live (the grace period after a stream ends doesn't pay). Payments are
counted from the show's start, so a restart doesn't pay twice. Extra amounts for viewers who
chatted within the last M minutes and for subscribers add up.

Who is present: the platform's viewer list (`chat.presentViewers`; on Twitch the bot needs the
scope `moderator:read:chatters`), plus everyone who chatted within the last M minutes (viewer lists lag behind joins). A
missing scope or a failing lookup falls back to chatters and logs one warning per show. The bot
account and the names on the ignore list (default: streamelements, nightbot, streamlabs,
moobot, fossabot) never earn.

## Chat commands

Shipped as plugin commands; names, aliases, who can use them, limits and every reply text can
be changed on the Commands page. Without a currency, a command uses the default one; with no
currencies at all, the commands don't answer.

| Command                                               | Who      | Does                                                                                                                  |
| ----------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------- |
| `!points`                                             | Everyone | Your balance.                                                                                                         |
| `!points <currency>` / `!points <viewer>`             | Everyone | Yours in that currency / their balance (`@name` is always a viewer).                                                  |
| `!points <currency> <viewer>`                         | Everyone | Their balance in that currency.                                                                                       |
| `!points add/remove/set <viewer> <amount> [currency]` | Mods     | Needs adjust rights; `remove ... all` empties the balance.                                                            |
| `!top [currency]`                                     | Everyone | The top five in one line (each place uses the "One place" text).                                                      |
| `!give <viewer> <amount> [currency]`                  | Everyone | Gives from your balance; `all` gives everything. Not to yourself or the bot, and only when the currency allows gifts. |

Currency names with spaces need quotes in chat: `!give @kim 5 "Spring Petals"`.

Argument types other commands can use: **Currency** (`currency:currency`: a name, singular or
plural, ignoring case) and **Amount** (`currency:amount`: a whole number or `all`; flows always
see the number that moved). Their problem texts are under Argument messages.

## Import and export

Viewers > Currencies > Setup > a currency > Import and export (permission "Import and export"). Export
downloads `<name>-<YYYY-MM-DD>.json`; import reads the same format, so balances from other bots
can be converted with a small script:

```json
{
  "format": "petalbot-currency",
  "version": 1,
  "currency": { "name": "Points", "singular": "point", "plural": "points", "group": null },
  "balances": [
    {
      "platform": "twitch",
      "id": "12345",
      "login": "robin",
      "displayName": "Robin",
      "amount": 120
    },
    { "platform": "twitch", "login": "kim", "amount": 40 }
  ]
}
```

- Each balance needs an `id` or a `login` on its platform; `amount` is a whole number. An entry
  with an `id` is used as is. Logins alone are looked up on the platform (ignoring case); the
  ones that aren't found, or whose platform isn't connected, become unclaimed balances.
- Entries for the same viewer are added together; entries of 0 are left out.
- Import shows a preview first (matched, unclaimed, skipped, invalid entries) and can skip
  balances below an amount. **Add** adds to the balances as they are when you import;
  **Replace** first empties every balance and unclaimed balance of the currency.
- Imports are kept in the history (kind `import`) and don't send "Balance changed" (no flow runs
  for thousands of balances). The file's `currency` is informational: import into an existing
  currency.
- Uploads may be up to 10 MiB (`POST /api/p/currency/import/<currency id>`); the export is
  `GET /api/p/currency/export/<currency id>`.

## Permissions

| Permission                             | Covers                                                                                     | Mods by default |
| -------------------------------------- | ------------------------------------------------------------------------------------------ | --------------- |
| Create currencies                      | New currencies (mod-created ones let mods adjust balances)                                 | yes             |
| Edit and delete currencies (dangerous) | Settings of currencies, archive, restore, delete, default currency, retention, ignore list | no              |
| Import and export (dangerous)          | Importing and exporting balances                                                           | no              |

**Adjusting** balances (panel, `!points add/remove/set`) is allowed to owners, to mods with
"Edit and delete currencies", and to mods when the currency's "Mods may adjust balances" is on.
Chat moderators count as mods.
