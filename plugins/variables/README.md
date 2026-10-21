# Variables

Shows the core's variables on stream and on the dashboard. Bundled and enabled by default.

- **Variable display** overlay: a template over global variables with named looks; flows show,
  hide and restyle it.
- **Variable** widget: one global variable with the buttons you pick (`+N`, `-N`, Set...,
  Reset, Show/Hide overlay). With none ticked it only shows the value.
- **Run flow** widget: a button that runs a manual flow, optionally after a second click.
- Flow steps **Show overlay**, **Hide overlay** and **Switch overlay look**.

It never changes variables on its own: the widgets call the core's browser-only RPCs, and the core
checks who pressed. Mods may press when the owner allows it on the flow or variable ("Mods may use
this from widgets"), or allows mods to edit flows.

## The display overlay

Configure it in Admin > Overlays:

- **Shows:** a template like `{vars.hydrate} / {vars.goal} hydrates` (flow template syntax and
  formats, global variables only). It is stored with variable ids, so renaming a variable keeps it
  working.
- **Starts shown:** whether it is visible until a flow hides it. Flows' changes live in memory:
  after a restart every overlay starts as configured.
- **Looks:** font, size, color, backdrop color, corner radius, backdrop image and CSS, one tab per
  look. Flows switch between them by name; the default look is used otherwise.

"Show for 5 s" is three steps: Show overlay -> Wait 5 s -> Hide overlay.

### CSS hooks

Animations are CSS. Each look's CSS is active while that look is.

| Hook                      | What it is                                                    |
| ------------------------- | ------------------------------------------------------------- |
| `.pb-display`             | The root: font, color and backdrop from the look              |
| `.pb-value`               | The text                                                      |
| `[data-state="entering"]` | Being shown; animate the entrance here                        |
| `[data-state="shown"]`    | Shown                                                         |
| `[data-state="leaving"]`  | Being hidden; it disappears when its animations end (max 3 s) |
| `[data-look="Celebrate"]` | The active look                                               |
| `[data-changed]`          | Set for 600 ms after a shown value changed                    |
| `--value`, `--var-<name>` | The first number variable, and each number variable by name   |

Without CSS it fades in and out. For example:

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
