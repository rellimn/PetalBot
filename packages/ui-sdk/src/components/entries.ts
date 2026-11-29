export interface EntryOptions {
  /** Where `raw` splits into entries. */
  readonly separator: RegExp;
  /** Stripped from the start of each entry ("!" for command names). */
  readonly prefix?: string;
}

/**
 * `current` plus the entries in `raw`: split by `separator`, trimmed, a leading `prefix`
 * stripped, empty ones dropped, and those already present (ignoring case) left out.
 */
export function addEntries(
  current: readonly string[],
  raw: string,
  options: EntryOptions,
): string[] {
  const next = [...current];
  const seen = new Set(current.map((value) => value.toLowerCase()));
  for (const part of raw.split(options.separator)) {
    let value = part.trim();
    if (options.prefix !== undefined && options.prefix !== '' && value.startsWith(options.prefix)) {
      value = value.slice(options.prefix.length).trim();
    }
    if (value === '' || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    next.push(value);
  }
  return next;
}
