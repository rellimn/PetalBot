/**
 * Stream theme tokens in a component's CSS: `var(--theme-<name>)`. Names that aren't defined
 * (a typo, a renamed or removed own token) are listed in the editor; they never block saving.
 */

const TOKEN = /--theme-([a-z0-9-]+)/gi;

/** Every `--theme-<name>` in `css` that `known` doesn't have, once each, in order. */
export function unknownTokens(css: string, known: ReadonlySet<string>): string[] {
  const found: string[] = [];
  for (const match of css.matchAll(TOKEN)) {
    const name = match[1];
    if (name !== undefined && !known.has(name) && !found.includes(name)) found.push(name);
  }
  return found;
}
