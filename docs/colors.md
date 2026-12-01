# PetalBot colors

The selected panel palette pairs deep rose with warm neutrals in the light theme and inky
backgrounds in the dark theme. It should feel organized, easy to navigate, warm, friendly, and
professional. Brand consistency comes from one rose family, with shades chosen for contrast in
each theme.

**Selected accents: rose 600 (`#A53F62`) for light mode and rose 400 (`#D2849A`) for dark mode.**

This document records the selected target palette. Component usage follows the
[panel design guide](design-guide.md).

## Rose shade range

Deep rose 600 is the base color. The range varies lightness and chroma around its hue; lighter
shades become more muted. Shade 450 provides an intermediate step between 400 and 500.

| Shade | Hex |
| --- | --- |
| 50 | `#FEF6F8` |
| 100 | `#FBE9ED` |
| 200 | `#F2CCD5` |
| 300 | `#E4A7B7` |
| **400** | **`#D2849A`** |
| 450 | `#CA778F` |
| 500 | `#C16A84` |
| **600 — base** | **`#A53F62`** |
| 700 | `#85304D` |
| 800 | `#622539` |
| 900 | `#451C29` |
| 950 | `#271017` |

## Selected theme palettes

These are the selected values and their corresponding panel theme tokens. The dark shell, page,
and surface colors retain the inky backgrounds from the first Rose & ink preview.

| Role | Theme token | Light | Dark |
| --- | --- | --- | --- |
| Brand | `--pb-brand` | `#A53F62` · rose 600 | `#D2849A` · rose 400 |
| Primary button fill and selection markers | `--pb-accent` | `#A53F62` · rose 600 | `#D2849A` · rose 400 |
| Label on a filled accent button | `--pb-accent-fg` | `#FFFFFF` | `#171619` |
| Links and other accent text | `--pb-accent-text` | `#A53F62` · rose 600 | `#D2849A` · rose 400 |
| Shell: top bar and sidebar | `--pb-surface-1` | `#EAE5E6` | `#171619` |
| Page and input background | `--pb-bg` | `#F7F3F4` | `#211E22` |
| Surfaces and selected rows | `--pb-surface-2` | `#FFFDFD` | `#2D282E` |
| Borders and dividers | `--pb-border` | `#D9D0D5` | `#4C414B` |
| Main text | `--pb-text` | `#29252B` | `#F2EDF0` |
| Secondary text | `--pb-text-muted` | `#69616A` | `#C0B5BD` |

## Usage

- Use the theme's rose accent for the brand, primary actions, selection markers, and links.
  Keep most surfaces and ordinary text neutral so the interface remains easy to scan.
- Filled primary buttons use white labels in light mode and ink labels in dark mode. Label
  color is chosen against the button fill.
- Links use rose 600 in light mode and rose 400 in dark mode. In the preview, hovering adds an
  underline while retaining the text color.
- Selection combines a surface fill, an accent marker, and bold text, as specified in the design
  guide. Do not communicate state through color alone.
- Keep success, warning, and danger meanings separate from the brand accent; their usage is
  defined in the design guide.

The light-theme primary-button hover shown in the preview uses rose 700 (`#85304D`) with white
text. A distinct dark-theme hover shade and further interaction states remain to be specified.

## Verified contrast

The following pairings were checked against the browser's rendered colors in the selected
preview. Ratios are rounded to two decimal places for display; threshold checks use unrounded
values.

| Pairing | Foreground | Background | Contrast |
| --- | --- | --- | --- |
| Light primary-button label | `#FFFFFF` | `#A53F62` | 6.02:1 |
| Dark primary-button label | `#171619` | `#D2849A` | 6.44:1 |
| Light link text on a surface | `#A53F62` | `#FFFDFD` | 5.94:1 |
| Dark link text on a surface | `#D2849A` | `#2D282E` | 5.16:1 |
| Light primary-button label on hover | `#FFFFFF` | `#85304D` | 8.31:1 |

These text pairings exceed the
[WCAG 2.2 AA minimum of 4.5:1 for normal text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).
White text on the selected dark accent would produce only **2.80:1**, so use the ink label color.

Check contrast against the actual adjacent background when adding states or using these colors
on other surfaces. Meaningful control and state indicators need
[at least 3:1 contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html).
The shade range itself is not a guarantee that every possible pairing is accessible.
