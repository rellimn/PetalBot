# Variables

Shows the core's variables on stream and on the dashboard. Bundled and enabled by default.

- **Variable display** overlay: a global variable with its label, in a preset or a style of
  your own; flows show, hide and restyle it.
- **Variable** widget: one global variable with the buttons you pick (`+N`, `-N`, Set...,
  Reset, Show/Hide overlay). With none ticked it only shows the value.
- **Run flow** widget: a button that runs a manual flow, optionally after a second click.
- Flow steps **Show overlay**, **Hide overlay** and **Switch overlay look**.

It never changes variables on its own: the widgets call the core's browser-only RPCs, and the core
checks who pressed. Mods may press when the owner allows it on the flow or variable ("Mods may use
this from widgets"), or allows mods to edit flows.

## The display overlay

Create one in Admin > Overlays: it asks only for the variable. A new display shows the label and
the value ("hydrate 12") in the **Counter** style, like the counter overlay, with low-key
animations: a short fade and slide on show, a fade on hide, a small bump when the value changes.

Its settings:

- **Variable**, **Label** (empty: the variable's name), **Size** (small, medium, large) and
  **Starts shown** (whether it is visible until a flow hides it; flows' changes live in memory,
  so after a restart every overlay starts as configured).
- **Style**: the built-in **Counter** preset, one of your saved styles, or **Custom (this overlay
  only)**.

Under **Advanced**:

- **Template**: replaces label and value, e.g. `{vars.hydrate} / {vars.goal} hydrates` (flow
  template syntax and formats, global variables only). It is stored with variable ids, so renaming
  a variable keeps it working.
- The style's **looks**: name, font, size, color, backdrop color, corner radius, backdrop image
  and CSS, one tab per look, and the default look. Empty fields follow the stream theme ("Theme"), and an
  empty size follows the Size choice ("From Size").
  - A preset is read-only: **Make a copy to edit** turns it into this overlay's own looks, which
    look exactly the same until you change something.
  - A saved style is shared: editing it here changes it for every overlay that uses it ("Also
    used by" names them), and they update live.
  - Custom looks belong to this overlay; **Save as shared style** saves them under a name for
    other overlays to use.

The **Overlay styles** page lists the saved styles with the overlays that use them, and renames
or deletes them. A style in use can't be deleted.

Flows switch looks by name. A look the style lacks (renamed in a shared style, say) is no error:
Show overlay and Switch overlay look use the style's default look and name the look they used.

"Show for 5 s" is three steps: Show overlay -> Wait 5 s -> Hide overlay.

### CSS hooks

Animations are CSS. Each look's CSS is active while that look is.

| Hook                      | What it is                                                    |
| ------------------------- | ------------------------------------------------------------- |
| `.pb-display`             | The root: font, color and backdrop from the look              |
| `.pb-label`               | The label; only without a template                            |
| `.pb-value`               | The value, or the whole text of a template                    |
| `[data-state="entering"]` | Being shown; animate the entrance here                        |
| `[data-state="shown"]`    | Shown                                                         |
| `[data-state="leaving"]`  | Being hidden; it disappears when its animations end (max 3 s) |
| `[data-look="Celebrate"]` | The active look                                               |
| `[data-size="medium"]`    | The Size choice                                               |
| `[data-changed]`          | Set for 600 ms after a shown value changed                    |
| `--value`, `--var-<name>` | The first number variable, and each number variable by name   |

A look's CSS can use the stream theme's `--theme-*` tokens (`--theme-surface`, `--theme-accent`,
your own `--theme-<name>` ...), so it follows the theme the overlay uses.

Without CSS it fades in and out. The Counter preset's CSS shows a complete example after **Make
a copy to edit**. A small one:

```css
.pb-display[data-state='entering'] {
  animation: pop 400ms ease-out;
}
@keyframes pop {
  from {
    transform: scale(0.5);
    opacity: 0;
  }
}
```
