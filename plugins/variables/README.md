# Stream variables

Plugin id `variables`. Shows the core's variables on stream and on the dashboard. Bundled and
enabled by default.

- **Variable display** overlay: global variables drawn by a **component** (HTML/SVG + CSS with
  slots and modes); flows show, hide and switch its mode.
- **Variable** widget: one global variable with the buttons you pick (`+N`, `-N`, Set...,
  Reset, Show/Hide overlay). With none ticked it only shows the value.
- **Run flow** widget: a button that runs a manual flow, optionally after a second click.
- Flow steps **Show overlay**, **Hide overlay** and **Switch overlay mode**.
- **Components** page: write and preview components, and share them as files.

It never changes variables on its own: the widgets call the core's browser-only RPCs, and the core
checks who pressed. Mods may press when the owner allows it on the flow or variable ("Mods may use
this from widgets"), or when they have the permission Edit flows (for flows) or Edit variables
(for variables).

## The display overlay

Create one in Stream > Overlays (overlay "Stream variables > display"), then pick the variable on
its page. A new display shows the label and the value ("hydrate 12") with the built-in **Counter** component, like the counter overlay, with
low-key animations: a short fade and slide on show, a fade on hide, a small bump when the value
changes.

Its settings:

- **Variable**: the overlay's variable. Slots without a binding follow it.
- **Component**: the built-in Counter or one of yours.
- **Slots**: one row per slot of the component. Bind it to **Overlay's variable** (default: a
  number slot shows its value, a text slot its name), a **Variable**, a **Variable name** (text
  slots) or **Fixed** text, e.g. "Daily subs (eating a chili)". Bindings are kept by slot, so
  renaming a slot in the component keeps them. Only the first 20 different variables (the
  overlay's and the bound ones) show on stream; the form says so when there are more.
- **Starts shown**: whether it is visible until a flow hides it. Flows' changes live in memory,
  so after a restart every overlay starts as configured.
- **Theme** (Stream > Overlays): the stream theme it follows, plus its own token overrides.

The name and these settings are saved together from the Configuration footer. An instance whose
stored settings no longer fit (made by an older version) asks for the variable first.

## Components

A component is markup (HTML and inline SVG) and CSS with declared **slots** and **modes**. The
**Components** page lists them in a table with the overlays that use them; a row opens the
editor: code on the left (Markup, CSS, Slots & Modes), a live preview on the right (below on
narrow screens) with sample values, a mode control (Automatic or one mode), the stream theme and
a background. Every overlay that uses a component changes when you save it. **New component**
asks for a name and opens an unsaved draft; like **Duplicate** and **Make a copy to edit**, it is
stored by its first Save (leaving an unsaved draft asks first).

- **Slots** have a name, a type (number or text) and a sample value. In the markup they use the
  flow template syntax and formats: `{current}`, `{n | plural 'sub' 'subs'}`. Only slot names
  can be used there. "Insert slot" puts a slot at the cursor, optionally with a format.
- **Modes**: one is the default. A mode may have conditions on the slots (`current` is at least
  `goal`, `hint` contains "chili", ...), all of which must hold. While no flow holds a mode, the
  first mode in the list whose conditions hold applies, else the default mode. A mode without
  conditions only applies when it is the default or a flow switches to it.
- **CSS**: number slots are `--<name>` on `.pb-root`, stream theme tokens are `--theme-<name>`.
  "Insert token" puts `var(--theme-<name>)` at the cursor (grouped by kind, own tokens
  included). A `--theme-...` name that no token has is listed as "Unknown token" under the
  editor; it doesn't block saving (a token may be renamed later).
- Built-in components are read-only; **Make a copy to edit** starts your own from one.
- **Export** saves a component as a `.petalbot-component.json` file; **Import** adds one (a
  taken name gets " (2)") and says what the overlay would remove from its markup. Files hold no
  bindings.

### Flows

- **Show overlay** and **Hide overlay** never change the mode.
- **Switch overlay mode** holds a mode until a flow ends it: another mode, or `automatic` to let
  the conditions decide again. With **seconds** it goes back to automatic by itself ("hype for
  30 s"). A mode the component doesn't have counts as automatic. The step answers the mode the
  overlay is in now.

"Show for 5 s" is three steps: Show overlay -> Wait 5 s -> Hide overlay.

### What markup may contain

Components are data, never code. Before anything is shown, the markup goes through an
allow-list: no `<script>`, `<style>` (use the CSS field), `<iframe>`, `<object>`, `<embed>`,
`<form>`, `<a>`, `<link>`, `<meta>`, `<base>` or `<foreignObject>`, no `on...` attributes, and
only `https:`, `data:image/...` and `#` URLs. SVG animations (`<animate>`, `<set>`) may only
animate presentation attributes such as `opacity`, `fill` or `transform`. Slot values are always
inserted as text, and never into a URL attribute (`href`, `src`, `srcset`, ...). The editor lists what would be removed. The
overlay page also blocks inline scripts and `eval`. Each display renders inside its own shadow
root, so a component's CSS can't reach the page or other overlays.

### CSS hooks

| Hook                        | What it is                                                    |
| --------------------------- | ------------------------------------------------------------- |
| `.pb-root`                  | The root around your markup                                   |
| `[data-mode="reached"]`     | The active mode                                               |
| `[data-state="entering"]`   | Being shown; animate the entrance here                        |
| `[data-state="shown"]`      | Shown                                                         |
| `[data-state="leaving"]`    | Being hidden; it disappears when its animations end (max 3 s) |
| `[data-changed~="current"]` | For 600 ms after that slot's value changed                    |
| `--current`                 | Each number slot as a number (`0` when its value isn't one)   |

The stream theme's `--theme-*` tokens (`--theme-surface`, `--theme-accent`, your own
`--theme-<name>` ...) reach inside, so components follow the theme the overlay uses.

### Example: a daily sub goal heart

Slots `current` (number), `goal` (number) and `hint` (text); modes `normal` (default) and
`reached` with the condition `current` is at least `goal`. Bind `current` to the overlay's
variable (`subsToday`), `goal` to `subGoal` and `hint` to fixed text.

```html
<svg class="heart" viewBox="0 0 100 90">
  <defs>
    <clipPath id="shape">
      <path d="M50 85 L10 45 A22 22 0 0 1 50 15 A22 22 0 0 1 90 45 Z" />
    </clipPath>
  </defs>
  <rect class="fill" clip-path="url(#shape)" x="0" y="0" width="100" height="90" />
  <path class="frame" d="M50 85 L10 45 A22 22 0 0 1 50 15 A22 22 0 0 1 90 45 Z" />
</svg>
<span class="count">{current} : {goal}</span>
<p class="hint">{hint}</p>
```

```css
.pb-root {
  position: relative;
  width: 220px;
  text-align: center;
  color: var(--theme-text);
  font-family: var(--theme-font-display);
}
.frame {
  fill: none;
  stroke: var(--theme-text);
  stroke-width: 3;
}
.fill {
  fill: var(--theme-accent);
  transform-origin: bottom;
  transform: scaleY(min(calc(var(--current) / max(var(--goal), 1)), 1));
  transition: transform 600ms ease-out;
}
.count {
  position: absolute;
  inset: 34% 0 auto;
  font-size: 2em;
  font-weight: var(--theme-weight-bold);
}
.pb-root[data-changed~='current'] .heart {
  animation: beat 400ms ease-out;
}
.pb-root[data-mode='reached'] .heart {
  animation: beat 1s ease-in-out infinite;
}
@keyframes beat {
  50% {
    transform: scale(1.08);
  }
}
```

## What changed in 3.0.0

Looks, saved styles, Size, Label and Template are gone: components replace them, and old display
configs show nothing until you save them again. Flows with **Switch overlay look** or **Show
overlay** with a look are marked as problems; use **Switch overlay mode** instead.
