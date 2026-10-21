# Variables

Shows the core's variables on stream and on the dashboard:

- **Variable display** overlay: a template over global variables (`{vars.hydrate} / {vars.goal} hydrates`) with named looks; flows show, hide and restyle it.
- **Variable** widget: one variable with the buttons you pick.
- **Run flow** widget: a button that runs a manual flow.
- Flow steps **Show overlay**, **Hide overlay** and **Switch overlay look**.

It never changes variables on its own: the widgets call the core's browser-only RPCs, and the core
checks who pressed.
