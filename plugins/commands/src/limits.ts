import type { Limits } from './model.ts';

/** Drops old entries once a map grows past this (per-viewer keys pile up). */
const PRUNE_AT = 5000;

function prune(map: Map<string, number>, before: number): void {
  if (map.size < PRUNE_AT) return;
  for (const [key, until] of map) if (until <= before) map.delete(key);
}

/** Cooldowns per entry and scope (`all` or a connection), in memory: a restart clears them. */
export class Cooldowns {
  readonly #now: () => number;
  /** Key -> the time the cooldown ends. */
  readonly #global = new Map<string, number>();
  readonly #viewers = new Map<string, number>();

  constructor(now: () => number) {
    this.#now = now;
  }

  blocked(entry: string, scope: string, viewer: string, limits: Limits): boolean {
    const now = this.#now();
    return (
      (limits.cooldownSeconds > 0 && (this.#global.get(`${entry}|${scope}`) ?? 0) > now) ||
      (limits.viewerCooldownSeconds > 0 &&
        (this.#viewers.get(`${entry}|${scope}|${viewer}`) ?? 0) > now)
    );
  }

  use(entry: string, scope: string, viewer: string, limits: Limits): void {
    const now = this.#now();
    if (limits.cooldownSeconds > 0) {
      this.#global.set(`${entry}|${scope}`, now + limits.cooldownSeconds * 1000);
    }
    if (limits.viewerCooldownSeconds > 0) {
      prune(this.#viewers, now);
      this.#viewers.set(`${entry}|${scope}|${viewer}`, now + limits.viewerCooldownSeconds * 1000);
    }
  }
}

export interface UsageSettings {
  readonly usageViewerSeconds: number;
  readonly usageCommandSeconds: number;
}

/**
 * Limits usage replies only: at most one per viewer per command, and one per command across
 * viewers, in their windows. A command's subcommands share its key.
 */
export class UsageThrottle {
  readonly #now: () => number;
  readonly #commands = new Map<string, number>();
  readonly #viewers = new Map<string, number>();

  constructor(now: () => number) {
    this.#now = now;
  }

  /** Whether a usage reply may go out now; records it when it may. */
  allow(command: string, viewer: string, settings: UsageSettings): boolean {
    const now = this.#now();
    const viewerKey = `${command}|${viewer}`;
    if ((this.#commands.get(command) ?? 0) > now) return false;
    if ((this.#viewers.get(viewerKey) ?? 0) > now) return false;
    this.#commands.set(command, now + settings.usageCommandSeconds * 1000);
    prune(this.#viewers, now);
    this.#viewers.set(viewerKey, now + settings.usageViewerSeconds * 1000);
    return true;
  }
}
