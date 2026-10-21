/** Stream theme tokens become `--theme-<name>` on the page; names gone from `theme` are removed. */
export function applyTheme(
  root: HTMLElement,
  theme: Readonly<Record<string, string>>,
  previous: Readonly<Record<string, string>>,
): void {
  for (const name of Object.keys(previous)) {
    if (!Object.hasOwn(theme, name)) root.style.removeProperty(`--theme-${name}`);
  }
  // setProperty takes one declaration's value: a value can't add rules of its own.
  for (const [name, value] of Object.entries(theme)) {
    root.style.setProperty(`--theme-${name}`, value);
  }
}
