/**
 * Earn while watching: one ticker for every currency. A currency pays at the boundaries of its
 * interval, counted from the show's start, while at least one connection of the show is live.
 * Who is present comes from the platform's viewer list, or from who chatted recently where
 * there is none (or it can't be read).
 */
import type { z } from 'zod';
import type { Viewer } from '@petalbot/sdk';
import type { ChatMessage, PresentViewersResult } from '@petalbot-plugin/chat/contract';
import type { Show } from '@petalbot-plugin/stream/contract';
import type { StoredCurrency } from './currencies.ts';
import type { Payment } from './ledger.ts';

export type { Payment } from './ledger.ts';

const MINUTE = 60_000;
/** How long a chatter is remembered (the longest interval). */
const REMEMBER_MS = 60 * MINUTE;

interface Seen {
  readonly viewer: Viewer;
  readonly subscriber: boolean;
  readonly at: number;
}

/** Who chatted when, per platform and user id (the bot's messages aren't counted). */
export class Chatters {
  readonly #seen = new Map<string, Seen>();

  seen(message: ChatMessage, now: number): void {
    if (message.fromBot) return;
    const { id, login, displayName, badges } = message.user;
    const { platform, connection } = message.source;
    this.#seen.set(`${platform}:${id}`, {
      viewer: { id, login, displayName, platform, connection },
      subscriber: badges.subscriber,
      at: now,
    });
    for (const [key, entry] of this.#seen) {
      if (entry.at < now - REMEMBER_MS) this.#seen.delete(key);
    }
  }

  /** Who chatted on `connection` at or after `since`. */
  active(connection: string, since: number): Viewer[] {
    return [...this.#seen.values()]
      .filter((entry) => entry.viewer.connection === connection && entry.at >= since)
      .map((entry) => entry.viewer);
  }

  last(platform: string, id: string): Seen | undefined {
    return this.#seen.get(`${platform}:${id}`);
  }
}

/** The first `startedAt + k * minutes` (k >= 1) strictly after `now`. */
export function nextBoundary(startedAt: number, minutes: number, now: number): number {
  const period = minutes * MINUTE;
  const k = Math.max(1, Math.floor((now - startedAt) / period) + 1);
  return startedAt + k * period;
}

export interface EarnerDeps {
  show(): Promise<Show | null>;
  present(connection: string): Promise<z.output<typeof PresentViewersResult>>;
  /** Per connection, the bot account's user id. */
  bots(): Promise<ReadonlyMap<string, string>>;
  currencies(): readonly StoredCurrency[];
  /** Logins (lowercase) that never earn. */
  ignore(): Promise<ReadonlySet<string>>;
  pay(currency: string, showId: string, payments: Payment[]): void;
  warn(message: string, fields: Record<string, unknown>): void;
  now(): number;
  readonly chatters: Chatters;
}

interface Present {
  readonly viewer: Viewer;
  readonly subscriber: boolean | undefined;
}

/** Per live connection: its viewer list, or null when only recent chatters count. */
type Presence = ReadonlyMap<string, readonly Present[] | null>;

export class Earner {
  readonly #deps: EarnerDeps;
  #show: string | undefined;
  /** Per currency: when it pays next, and for which interval that was computed. */
  readonly #next = new Map<string, { at: number; minutes: number }>();
  /** `<connection> <cause>` warned about in this show. */
  readonly #warned = new Set<string>();

  constructor(deps: EarnerDeps) {
    this.#deps = deps;
  }

  async tick(): Promise<void> {
    const deps = this.#deps;
    const show = await deps.show();
    if (show === null) return;
    if (show.id !== this.#show) {
      this.#show = show.id;
      this.#next.clear();
      this.#warned.clear();
    }
    const now = deps.now();
    const due: StoredCurrency[] = [];
    for (const currency of deps.currencies()) {
      const { enabled, minutes } = currency.earning;
      if (currency.archived || !enabled) {
        this.#next.delete(currency.id);
        continue;
      }
      const next = this.#next.get(currency.id);
      if (next?.minutes !== minutes) {
        this.#next.set(currency.id, { at: nextBoundary(show.startedAt, minutes, now), minutes });
        continue;
      }
      if (now < next.at) continue;
      due.push(currency);
      next.at = nextBoundary(show.startedAt, minutes, now);
    }
    // Boundaries in the grace period pass without paying: it is for restarts, not for viewers.
    if (due.length === 0 || show.live.length === 0) return;

    const presence = await this.#presence(show.live);
    const bots = await deps.bots();
    const ignore = await deps.ignore();
    for (const currency of due) {
      const { amount, minutes, chatterBonus, subscriberBonus } = currency.earning;
      const since = now - minutes * MINUTE;
      const viewers = new Map<string, Present>();
      // Every connection's bot account, on every connection (one bot may sit in another's chat).
      const botKeys = new Set(
        [...bots].map(([connection, id]) => `${connection.split(':')[0] ?? ''}:${id}`),
      );
      for (const [connection, listed] of presence) {
        // Viewer lists lag behind joins: who chatted recently counts as present too.
        const here = [
          ...(listed ?? []),
          ...deps.chatters
            .active(connection, since)
            .map((viewer) => ({ viewer, subscriber: undefined })),
        ];
        for (const present of here) {
          const { viewer } = present;
          const key = `${viewer.platform}:${viewer.id}`;
          if (botKeys.has(key) || ignore.has(viewer.login.toLowerCase())) continue;
          if (!viewers.has(key)) viewers.set(key, present);
        }
      }
      const payments = [...viewers.values()].map(({ viewer, subscriber }) => {
        const last = deps.chatters.last(viewer.platform, viewer.id);
        const chatted = last !== undefined && last.at >= since;
        const subscribed = subscriber ?? last?.subscriber ?? false;
        return {
          viewer,
          amount: amount + (chatted ? chatterBonus : 0) + (subscribed ? subscriberBonus : 0),
        };
      });
      if (payments.length > 0) deps.pay(currency.id, show.id, payments);
    }
  }

  async #presence(live: readonly string[]): Promise<Presence> {
    const presence = new Map<string, readonly Present[] | null>();
    for (const connection of live) {
      let listed: readonly Present[] | null = null;
      try {
        const answer = await this.#deps.present(connection);
        if (answer.ok) {
          listed = answer.viewers.map(({ subscriber, ...viewer }) => ({ viewer, subscriber }));
        } else if (answer.error.code !== 'unsupported-capability') {
          this.#warnOnce(connection, answer.error.code);
        }
      } catch (error) {
        this.#warnOnce(connection, 'failed', error);
      }
      presence.set(connection, listed);
    }
    return presence;
  }

  #warnOnce(connection: string, cause: string, error?: unknown): void {
    const key = `${connection} ${cause}`;
    if (this.#warned.has(key)) return;
    this.#warned.add(key);
    this.#deps.warn('Viewers present could not be read; paying recent chatters only', {
      connection,
      cause,
      ...(error === undefined ? {} : { error }),
    });
  }
}
