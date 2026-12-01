/**
 * The time zones to offer: the browser's first (the likely pick), then the rest A-Z, with UTC
 * and the stored zone added (the browser's list may name a zone differently).
 */
export function zoneOrder(current: string, browser: string, known: readonly string[]): string[] {
  const rest = [...new Set([current, 'UTC', ...known])]
    .filter((name) => name !== browser)
    .toSorted();
  return [browser, ...rest];
}
