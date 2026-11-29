import type { Limits, Role } from '../model.ts';

export const ROLE_OPTIONS: readonly { value: Role; label: string }[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'subscriber', label: 'Subscribers and up' },
  { value: 'vip', label: 'VIPs and up' },
  { value: 'mod', label: 'Mods and up' },
  { value: 'broadcaster', label: 'Broadcaster only' },
];

export const roleLabel = (role: Role): string =>
  ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role;

/** `10 s, 60 s per viewer, 3 per stream`, or `None`. */
export function limitsSummary(limits: Limits): string {
  const parts = [
    limits.cooldownSeconds > 0 ? `${String(limits.cooldownSeconds)} s` : '',
    limits.viewerCooldownSeconds > 0 ? `${String(limits.viewerCooldownSeconds)} s per viewer` : '',
    limits.perShow > 0 ? `${String(limits.perShow)} per stream` : '',
    limits.perViewerPerShow > 0 ? `${String(limits.perViewerPerShow)} per viewer per stream` : '',
  ].filter((part) => part !== '');
  return parts.length === 0 ? 'None' : parts.join(', ');
}

/** A plugin as the panel names it (navigation, permissions): its id, capitalized. */
export const pluginLabel = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1);

/** Names and aliases as typed: `!a, b c` -> `['a', 'b', 'c']`. */
export const namesOf = (text: string): string[] =>
  text
    .split(/[\s,]+/)
    .map((name) => name.replace(/^!/, '').toLowerCase())
    .filter((name) => name !== '');

/** A copy without `key` (optional fields must be left out, not set to undefined). */
export function omit<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)) as Omit<T, K>;
}
