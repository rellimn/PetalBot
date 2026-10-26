/** A command as matching sees it: its names and entries (`null` is the root entry). */
export interface IndexCommand {
  readonly key: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly subs: readonly (string | null)[];
}

interface Indexed {
  readonly key: string;
  readonly subs: ReadonlySet<string>;
}

/** Names and aliases (lowercase, without `!`) to commands. */
export type Index = ReadonlyMap<string, Indexed>;

export interface Match {
  readonly key: string;
  /** The subcommand the first word named, else `null` (the root entry). */
  readonly sub: string | null;
  /** The name or alias used, lowercase. */
  readonly typed: string;
  /** Everything after the name (and subcommand), leading spaces removed. */
  readonly argsText: string;
}

/**
 * Indexes commands in order: the first one keeps a name, a later command that claims a taken
 * name or alias doesn't match at all and gets a conflict text.
 */
export function buildIndex(commands: readonly IndexCommand[]): {
  index: Index;
  conflicts: ReadonlyMap<string, string>;
} {
  const index = new Map<string, Indexed>();
  const owners = new Map<string, string>();
  const conflicts = new Map<string, string>();
  for (const command of commands) {
    const names = [command.name, ...command.aliases].map((name) => name.toLowerCase());
    const taken = names.find((name) => owners.has(name));
    if (taken !== undefined) {
      conflicts.set(command.key, `!${taken} is taken by !${owners.get(taken) ?? taken}`);
      continue;
    }
    const indexed: Indexed = {
      key: command.key,
      subs: new Set(command.subs.filter((sub): sub is string => sub !== null)),
    };
    for (const name of names) {
      owners.set(name, command.name);
      index.set(name, indexed);
    }
  }
  return { index, conflicts };
}

const FIRST_WORD = /^(\S+)(.*)$/s;

/** The command a message starts with (`!name` followed by a space or the end). */
export function matchMessage(text: string, index: Index): Match | undefined {
  if (!text.startsWith('!')) return undefined;
  const head = FIRST_WORD.exec(text.slice(1));
  if (head === null) return undefined;
  const typed = (head[1] ?? '').toLowerCase();
  const command = index.get(typed);
  if (command === undefined) return undefined;
  let rest = (head[2] ?? '').trimStart();
  let sub: string | null = null;
  const next = FIRST_WORD.exec(rest);
  const word = next?.[1]?.toLowerCase();
  if (word !== undefined && command.subs.has(word)) {
    sub = word;
    rest = (next?.[2] ?? '').trimStart();
  }
  return { key: command.key, sub, typed, argsText: rest };
}
