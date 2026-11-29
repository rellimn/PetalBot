/**
 * A plugin command's declared defaults against the user's changes, computed from the stored data
 * (never from the fields on screen: unselected subcommands and folded texts aren't rendered).
 */
import {
  entryKey,
  type EntryOverride,
  type Limits,
  type Overrides,
  type PluginCommandInfo,
  type PluginEntry,
} from '../model.ts';

/** What the plugin command editor edits: the overrides without what the server keeps itself. */
export type Draft = Omit<Overrides, 'info' | 'pluginId'>;

const LIMIT_KEYS = [
  'cooldownSeconds',
  'viewerCooldownSeconds',
  'perShow',
  'perViewerPerShow',
  'countAcross',
] as const satisfies readonly (keyof Limits)[];

const sameNames = (a: readonly string[], b: readonly string[]) => a.join(',') === b.join(',');

/** The draft with every override that differs from the declared defaults removed. */
export function resetAll(draft: Draft): Draft {
  return { ...(draft.enabled === undefined ? {} : { enabled: draft.enabled }), entries: {} };
}

/** The entry's fields that differ: role, each limit key, each reply key, usage. */
export function entryChanges(
  entry: PluginEntry,
  change: EntryOverride | undefined,
): {
  readonly role: boolean;
  readonly limits: Record<keyof Limits, boolean>;
  readonly replies: Record<string, boolean>;
  readonly usage: boolean;
} {
  const limits = change?.limits;
  return {
    role: change?.role !== undefined && change.role !== entry.role,
    limits: Object.fromEntries(
      LIMIT_KEYS.map((key) => [key, limits !== undefined && limits[key] !== entry.limits[key]]),
    ) as Record<keyof Limits, boolean>,
    replies: Object.fromEntries(
      Object.entries(entry.replies).map(([key, reply]) => {
        const text = change?.replies?.[key];
        return [key, text !== undefined && text !== reply.template];
      }),
    ),
    usage: change?.usage !== undefined && change.usage !== '',
  };
}

const changedAt = (entry: PluginEntry, change: EntryOverride | undefined): boolean => {
  const changes = entryChanges(entry, change);
  return (
    changes.role ||
    changes.usage ||
    Object.values(changes.limits).some(Boolean) ||
    Object.values(changes.replies).some(Boolean)
  );
};

/** Whether anything in the draft (name, aliases, any entry's role, limits, replies, usage) is overridden. */
export function hasOverrides(
  draft: Draft,
  name: string,
  aliases: readonly string[],
  info: PluginCommandInfo,
): boolean {
  return (
    name !== info.name ||
    !sameNames(aliases, info.aliases) ||
    info.entries.some((entry) => changedAt(entry, draft.entries[entryKey(entry.sub)]))
  );
}

/**
 * The draft as stored: overrides equal to their defaults and empty entries left out, so a value
 * set back by hand is no change.
 */
export function normalized(draft: Draft, info: PluginCommandInfo): Draft {
  const entries: Record<string, EntryOverride> = {};
  for (const entry of info.entries) {
    const key = entryKey(entry.sub);
    const change = draft.entries[key];
    if (change === undefined) continue;
    const changes = entryChanges(entry, change);
    const replies = Object.fromEntries(
      Object.entries(change.replies ?? {}).filter(([reply]) => changes.replies[reply] === true),
    );
    const kept: EntryOverride = {
      ...(changes.role ? { role: change.role } : {}),
      ...(change.limits !== undefined && Object.values(changes.limits).some(Boolean)
        ? { limits: change.limits }
        : {}),
      ...(Object.keys(replies).length > 0 ? { replies } : {}),
      ...(changes.usage ? { usage: change.usage } : {}),
    };
    if (Object.keys(kept).length > 0) entries[key] = kept;
  }
  return {
    ...(draft.name === undefined || draft.name === info.name ? {} : { name: draft.name }),
    ...(draft.aliases === undefined || sameNames(draft.aliases, info.aliases)
      ? {}
      : { aliases: draft.aliases }),
    ...(draft.enabled === undefined ? {} : { enabled: draft.enabled }),
    entries,
  };
}
