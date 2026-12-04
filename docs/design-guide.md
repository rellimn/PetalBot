# PetalBot panel design guide

How panel pages look and behave, for core pages and plugin pages alike. The components and tokens
are in the [UI SDK reference](api/ui-sdk.md); this guide says when to use which. The rules follow
[IBM Carbon](https://carbondesignsystem.com/)'s guidelines, with the deviations listed at the end.

## 1. Grouping

- **A surface is one thing: one record or one save scope** (`Surface`). Its header carries the
  thing's name and its immediate controls (an On switch, a "..." menu with Delete). Sections
  inside a surface (`SurfaceSection`) are separated by a line and a heading in title case
  ("Arguments", "Count Limits"). Everything
  else (labels, buttons, messages) is in sentence case.
- **Save and Discard sit in the surface's footer** (`Surface`'s `save`), which stays visible while
  the surface is on screen. A page with two save scopes has two surfaces.
- **Cards are for independent objects only** (dashboard widgets, a grid of records), never for
  grouping the fields of one form.
- **Don't bend a component into a behaviour it wasn't made for.** When a page needs a pattern no
  shared component covers cleanly, add a new shared component (with a gallery entry and docs)
  instead of piling modes onto an old one.

## 2. Tones and shape

- Three tones: the **shell** (top bar, sidebar) is darkest, the **page** is one step lighter and
  inputs share its tone, **surfaces** (and menus, dialogs, selected rows) are lightest. In the
  light scheme the same order holds with white surfaces. Use the tokens (`--pb-surface-1`,
  `--pb-bg`, `--pb-surface-2`, `--pb-raised`), never fixed colors.
- **Corners are square** everywhere. Only round things stay round: status dots, switches,
  spinners.
- **One selection style** for "this is where you are": surface fill, a 3 px accent bar on the left,
  bold text (the sidebar's current page, the selected row of a list). List rows have no fill until
  selected or hovered.
- **Expansion indicator:** a chevron pointing left when closed and down when open
  (`ExpandChevron`), at the end of the row. A dropdown keeps its down chevron: it opens a menu, it
  doesn't fold anything.

## 3. Status, tags and color

1. **Mark exceptions, not the norm.** A running plugin, an enabled command or a set secret shows
   nothing. Off, Stopped, Failed, Not set, Reconnect required are marked.
   **Exception: connections.** Where people troubleshoot a connection (accounts, EventSub), the
   healthy state is shown too (`Status tone="ok"`: "Connected"), so they can see it is fine.
2. **Color only where attention is needed:** warning and danger, plus "Live" and a healthy
   connection in green. Otherwise green appears only in success toasts.
3. **States are `Status`: an icon and text**, never color alone.
4. **Categories are `Tag`: neutral and grey** (Dev only, Default, Built-in, Test).
   **Something that differs from its default** (a "Custom" text, a flow step's "continue on fail")
   is an outline `Tag` (`variant="outline"`): the default shows nothing.
5. Lists (`SelectionList`) apply this for you: an `ok` status shows nothing, `idle` shows its label
   as muted text, `warning` and `danger` show a `Status`. A note that is neither a state nor a
   category (the active stream theme) goes in the row's `hint`: muted text at the end of the row.

## 4. Buttons and icons

- **Primary (filled accent): at most one per view, and it is the next step.** In a save scope that
  is Save, and only while there are unsaved changes. On a page without a save scope it is the
  page's main action ("New flow").
- **Tertiary (accent outline)**: the page's main action when a save scope on the same page can
  claim the primary ("New command" next to a command editor).
- **Secondary and ghost** for everything else. Rarely used actions go into a "..." menu, placed
  on the inner edge of the group: left of the buttons when they are right-aligned (page headers,
  surface headers, table rows), so the main action stays outermost. A header with no main action
  has the "..." menu alone (an overlay instance: Rotate token, Delete).
- **Icons are 16 px**, never smaller. Icon-only buttons are squares at the control height, with a
  tooltip and an accessible name (`IconButton`'s `label`), and only for actions everybody
  recognizes: more ("..."), close, pin, settings, copy.
- **Icons come from the UI SDK's `icons`** (Material Symbols, Sharp style, outlined); plugins don't
  bring their own icon library.
- **Icons in text buttons only for high-importance actions** (a `plus` on "New ..."; never a typed
  "+").
- **A button group is consistent:** all buttons with icons or none. If only one would deserve an
  icon, use a menu or icon-only buttons instead.
- **The most important action is the outermost one** in every group (page headers, surface
  headers and footers, dialog footers, popovers, row actions): rightmost when the group is
  right-aligned, leftmost when left-aligned. **Elements that can appear or disappear** (a "Not
  saved" tag, a conditional button) sit on the inner edge, so the stable actions never shift.
- **Disabled menu items say why** with a hint under the label ("Make another currency the default
  first"), never only in a tooltip (touch screens have none).

## 5. Saving: edit-first and read-first

- **Switches act immediately** and appear only outside save scopes (a record's On switch, enabling
  a plugin, a permission grant). **Inside a save scope, on/off options are checkboxes.**
- **Edit-first pages** (settings, a command, a currency) are save scopes: changes wait for Save,
  and leaving with unsaved changes asks first: "Save your changes?" with Keep editing, Discard and
  Save (Save saves, then goes on), or only Keep editing and Discard while Save is blocked
  (`useUnsavedChanges`, built into `Surface`; `useLeave` for in-page switches). Whether a draft
  is dirty compares values (`sameValue`), never JSON text (key order differs).
- **Read-first views** (tables of live values, balances, logs) show plain values. Editing goes
  through an explicit action: a popover for one value (`EditPopover`), a dialog for more, each
  with its own Save/Cancel (Enter saves). A value that changes while its popover is open says so
  ("Changed to X meanwhile"), and where saving would overwrite the change, it offers "Use X".
- **Records drawn as blocks** (a flow's steps) edit a line in place, one at a time: a click turns
  the line into its field, Escape or a click elsewhere turns it back and keeps the edit. Rare
  options sit behind the selected block's "..." and show on the block once they differ from
  their default.
- Buttons that do something (+1, Run flow, Rotate token) act when clicked. Your own appearance
  preferences apply immediately.
- **Resets to a default** exist only where a default is declared (a plugin's command texts, a
  plugin's message), and show only while the value differs from it: a "Custom" tag and a "Reset
  to default" button by the field's label (`Field`'s `reset`; read-only views show only the tag).
  **Resets change the draft**: Save stores them, Discard undoes them, no confirm dialog.
- **"Reset all to defaults"** sits in the record's "..." menu, changes the draft only and is
  disabled when nothing differs; a menu that would hold only this item shows only while something
  differs. Compute it from the stored data, never from the fields on screen
  (folded options and unselected parts aren't rendered).
- **One save scope per surface, and the page owns it.** A plugin's own form inside a page's
  surface (an overlay's configure form) is controlled: it gets the draft, its issues and
  `onChange`, never a Save of its own. Checks the form needs belong on the schema.
- **Definitions shared by many records** (a theme's own tokens, which every theme has) are
  managed in their own dialog opened from the section that shows them ("Manage..."), where each
  change applies at once. The surface around it keeps its draft; a renamed definition carries its
  pending value along, a removed one drops it.
- **A new record that needs more than a name** (a component) opens as an unsaved draft after a
  name dialog; its first Save stores it, and leaving an untouched draft asks first.

## 6. Tables, times, dialogs, feedback, empty states

- **Tables** (`Table`): rows divided by lines, no row fill; header row in the surface tone; text left,
  numbers and actions right; row actions in a "..." menu. Wide tables scroll inside themselves,
  never the page. At narrow widths, decide per table which columns stay.
  Tables sort by their columns (`SortHeader`: click a header, again to reverse; text starts A-Z,
  numbers and times highest/newest first); each starts in its natural order. A table with a
  natural ranking shows the rank as a muted gutter column (`data-gutter`) that stays the rank
  while the table is filtered or sorted by another column. Exception: logs and events (live,
  time-ordered streams with server paging) don't sort by column; their filters narrow them.
- **Times** (`Time`) use the viewer's time zone. Under a day: relative ("5 min ago", ahead
  "in 5 min") with the exact date and time on hover. Further: date and time ("18 Nov, 21:14").
  Logs and events: the exact time, with the date when it isn't today.
- **Numbers that change while people watch** (clocks, timers, counters, amounts) use tabular
  figures (`Numeric`), so they don't jump.
- **Dialogs:** single-line creation dialogs submit on Enter, with the same checks as the button and
  never twice. Actions sit in the footer: the primary on the right, Cancel as a ghost button left
  of it. Errors go next to the field.
- **Feedback:** an inline notification (`Notification`) for a problem tied to a form or section,
  inside it; a toast for the result of an action you can't see on the page; a banner (`Banner`)
  for a page-wide state ("Currency is not running. Changes apply when it starts."). Every failed
  action shows something.
- **Empty states** (`EmptyState`): a title, one sentence, and the action that fills the page.
  "No matches" for a filter and a failed load (`LoadFailed`) are different states and say so.
- **Choices between two to four short options** that change what the rest of the form shows use a
  `SegmentedControl`; longer lists use a `Select`.
- **Tabs** (`Tabs`) switch between views of one page's content (global and per-viewer values); a
  `SegmentedControl` changes a value or a form. A feature with a live view and a setup is one
  sidebar entry with page tabs (`tabs` on the page), the live view first (Currencies: Balances,
  Setup); each tab has its own URL.
- **The control fits the value.** Short word lists (aliases, choice words) are a `TagInput`
  (`words` when each value is one word), longer lines a `ListEditor`, on/off inside a save scope a
  `Checkbox`, a fixed part of the value an `Input` `prefix`, a unit its `unit`. Numbers use
  `NumberInput`: it keeps what was typed and says "Enter a number" instead of dropping it; it has
  no stepper arrows (ArrowUp and ArrowDown step by 1). Never a free-text field that
  splits a list while you type. Values are checked as they are typed: the error sits by the field,
  worded as a fix, and Save waits with the reason in the footer.
- **Pickers** with many entries (values, flow steps, triggers) are searchable menus
  (`ValuePicker`, `SearchMenu`), grouped by task in the sidebar's order (step and trigger menus
  carry the sidebar's group icons; value pickers have none). Search spans each entry's label,
  description and group, and while searching the groups collapse into one list with the group at
  each row's end. The keyboard works from the search box: ArrowUp/ArrowDown move, Enter picks,
  Escape closes. Value pickers show labels ("Display name"), never paths; a picked value reads as
  its breadcrumb ("Chat message > User > Display name").
- **Values in text are pills** (`PillField`): a value reads as its breadcrumb on the raised tone
  inside the text box, never as `{path}`; typing `{` opens the value picker. Everything about one
  value (its inputs, how it shows, what happens when it's missing, Change value..., Remove) is in
  one value popover (`ValuePopover`), opened by clicking the pill; its changes apply at once.
- **Fixed or a value:** a setting that can be typed in or come from the flow has a Fixed | Value
  `SegmentedControl` in its head; a value shows as a chip (the pill in an input-like box) that
  opens the same popover. Settings that can only come from the flow show the chip alone.
- **Read-only views** (a role without the edit permission) show the same editor with disabled
  controls and no menus, resets or Save; "Custom" tags stay, and the page says once who can
  change it, with a link to Permissions.

## 7. Guidance instead of hint texts

Hints under fields are the exception. Let the controls carry the information:

| What the hint would say | Instead |
| --- | --- |
| An input format ("Separated by commas", "Without the !") | The control: a tag input (`TagInput`), a list editor (`ListEditor`), a fixed prefix (`Input`'s `prefix`); a pattern only as an error when broken, worded as a fix |
| A unit or special value ("Seconds after...", "0 = no cap") | A unit suffix in the field (`Input`'s `unit`); "No cap" as the empty value |
| A preview ("1 petal") | A live preview next to the field, styled as output |
| Where something lives ("Stream themes defines the themes") | A link to that page |
| A rule or consequence | A toggletip: an (i) next to the label that opens a few sentences (`Field`'s `info`, `Toggletip`) |
| A concept | A short toggletip (a "Learn more" link once docs exist) |

- **"No cap":** an optional limit is an empty field with the placeholder "No cap". Never a
  special value like 0.
- **Tooltips only name things** (icon-only buttons, truncated text). They never explain: touch
  screens can't show them and keyboards reach them badly.
- **Disabled controls say why.** An action someone can never take (a permission) is hidden, and
  the page says once why. A temporarily disabled action stays visible with its reason.
- **Errors say what to do**, never raw validation wording.
- **Say it once and briefly.** A note, hint or empty state is one sentence: what is the case and,
  if needed, what it means. No second sentence explaining who can fix it or where ("The YouTube
  plugin isn't running, so its accounts can't connect.", without "The owner can start it under
  Plugins.").
- **Labels work on their own.** A plugin's settings field descriptions become toggletips, so the
  label must make sense without them.

## 8. Navigation

- **The sidebar groups pages by task**, in fixed core groups: Stream, Chat, Viewers, Automation,
  Miscellaneous (pages without a group), Developer (pages of dev-only plugins) and System. Only
  Dashboard, Pinned and the group headers have icons; pages are text only. Groups start closed,
  the current page's group is always shown open, and empty groups are hidden.
- **Pins** are per user: the star in a page's header pins the page into Pinned at the top. Only
  sidebar entries have a star; detail pages (a flow, its runs) don't.
- **The filter** at the top of the sidebar matches page titles and group labels and marks the
  match; Escape clears it.
- **Every page has the shared page header:** the title, the pin star, a settings gear on plugin
  pages (owners, plugins with settings), then the page's actions on the right (plugins add theirs
  with `PageActions`). At narrow widths the actions wrap below the title.
- **Plugin settings live in System > Settings:** General first, then one entry per plugin. The
  page header's gear is the bridge from a feature's page to its settings, so people look there
  when an option isn't on the page. Platforms (Twitch, ...) are the exception: their whole setup
  (credentials and accounts) is on System > Accounts, and their Settings entry only links there.
- **List/detail pages** (pick on the left, edit on the right; `ListDetail`) become separate
  screens when the page area is narrow (phones): the list alone, then the selected item's detail
  at full width with a back link ("< Commands") above it. The back link goes through the leave
  guard like any other in-page switch. The phone's own Back button leaves the page.
- **Nothing scrolls the page sideways** at phone width (390 px): rows wrap, wide tables scroll
  inside themselves, header actions wrap below the title.

## 9. Deviations from Carbon

- Chevrons point left/down (Carbon: down/up).
- Section headings are in title case (Carbon: sentence case everywhere; we keep sentence case for
  everything else).
- Figtree and PetalBot's own colors instead of IBM Plex and Carbon's themes.
- Inputs are full boxes in the page tone (Carbon: a bottom border only).

## 10. Overlays

Stream overlays are a separate system: they follow the stream theme (`--theme-*` tokens), keep their
own fonts and rounded corners, and aren't bound by this guide's look. Value slots default to tabular
figures. Theme token values are checked by their kind where they are typed (color, size, font;
`other` only must not be empty).
