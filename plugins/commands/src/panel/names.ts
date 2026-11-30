/** The panel's checks of command names and aliases, worded as fixes (the server checks again). */

const NAME = /^[a-z0-9_]{1,30}$/;
const BAD_NAME = 'Use letters, digits and _ (at most 30)';

/** The name as stored: without a leading "!", lowercase. */
export const cleanName = (typed: string): string => typed.trim().replace(/^!/, '').toLowerCase();

/** What's wrong with a typed name, or undefined when it can be sent. */
export function nameProblem(typed: string): string | undefined {
  const name = cleanName(typed);
  if (name === '') return 'Enter a name';
  return NAME.test(name) ? undefined : BAD_NAME;
}

/**
 * What's wrong with a command's names: `name` for the Name field, `aliases` for Aliases. `taken`
 * is the name the server last reported as taken; it counts until that name is gone from the form.
 */
export function namesProblems(
  name: string,
  aliases: readonly string[],
  taken: string | undefined,
): { readonly name: string | undefined; readonly aliases: string | undefined } {
  const takenText = taken === undefined ? undefined : `!${taken} already exists`;
  const nameError = nameProblem(name) ?? (taken === name ? takenText : undefined);
  let aliasError: string | undefined;
  const bad = aliases.find((alias) => !NAME.test(alias));
  if (bad !== undefined)
    aliasError = `!${bad}: ${BAD_NAME.charAt(0).toLowerCase()}${BAD_NAME.slice(1)}`;
  else if (aliases.includes(name)) aliasError = "An alias can't repeat the name";
  else if (taken !== undefined && taken !== name && aliases.includes(taken)) aliasError = takenText;
  return { name: nameError, aliases: aliasError };
}
