# currency

Several currencies (points, petals, joke currencies for mods) with a balance per viewer, kept
safe: whole amounts that never go below 0, every change in one transaction and in the history.

## Currencies

Each currency has a name (unique ignoring case), a singular and plural label ("1 petal",
"5 petals"), an optional group, whether viewers may give it, whether mods may adjust balances,
and earn-while-watching settings. One currency is the default for chat commands; the first one
created becomes it.

Archive is the normal way to retire a currency: it disappears from chat, pickers and earning,
its balances and history stay, and restoring brings it back. Only an archived currency can be
deleted, which removes its balances and history.

## Permissions

| Permission                             | Covers                                                                                     | Mods by default |
| -------------------------------------- | ------------------------------------------------------------------------------------------ | --------------- |
| Create currencies                      | New currencies (mod-created ones let mods adjust balances)                                 | yes             |
| Edit and delete currencies (dangerous) | Settings of currencies, archive, restore, delete, default currency, retention, ignore list | no              |
| Import and export (dangerous)          | Importing and exporting balances                                                           | no              |
