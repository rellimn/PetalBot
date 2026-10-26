/**
 * The stream domain's server side: connections, pushed events, the activity buffer and live status.
 *
 * A connection is a live `stream.platform` provider. Its pushes become the matching events,
 * and stream keeps the last ones for the Activity widget.
 *
 * Guide: docs/plugin-guide.md#12-platforms-and-providers.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { definePlugin, sourceOf, type Disposer } from '@petalbot/sdk';
import {
  streamContract,
  type Activity,
  type ConnectionStatus,
  type StreamEvent,
} from './contract.ts';
import { RECENT_LIMIT } from './limits.ts';

/** The stored show; `endingAt` is set while every connection is offline. */
const StoredShow = z.object({
  id: z.string(),
  startedAt: z.number().int(),
  endingAt: z.number().int().optional(),
  /** When the last connection went offline (the show's end, if it ends). */
  offlineSince: z.number().int().optional(),
});
type StoredShow = z.output<typeof StoredShow>;

const MINUTE = 60_000;
/**
 * After a restart platforms register again only after their own startup (Twitch asks Helix
 * first): a stored show waits at least this long before it starts to end.
 */
const STARTUP_MS = 2 * MINUTE;

export default definePlugin(streamContract, {
  kv: { show: StoredShow },
  async setup(ctx) {
    const providers = ctx.providers('stream.platform');
    let recent: Activity[] = [];
    let stopEnding: Disposer | undefined;
    /** The show, also kept in KV so a restart of stream (or the core) keeps it. */
    let current: StoredShow | undefined = await ctx.kv.get('show');
    const store = (show: StoredShow | undefined) => {
      current = show;
      void (show === undefined ? ctx.kv.delete('show') : ctx.kv.set('show', show));
    };

    const fromInfo = (info: { live: boolean; since?: number | undefined }): ConnectionStatus =>
      info.live && info.since !== undefined
        ? { live: true, since: info.since }
        : { live: info.live };

    // The info is the only source of the live status: it survives a restart of stream and
    // can't be overtaken by queued pushes. Platforms update it on every transition.
    const liveNow = () =>
      providers.list().flatMap(({ key, info }) => {
        const status = fromInfo(info);
        return status.live ? [{ key, since: status.since }] : [];
      });
    const graceMs = () => ctx.settings.get().graceMinutes * MINUTE;

    const endShow = (show: StoredShow) => {
      stopEnding = undefined;
      store(undefined);
      ctx.emit('stream.showEnded', {
        id: show.id,
        startedAt: show.startedAt,
        endedAt: show.offlineSince ?? Date.now(),
      });
    };
    const armEnd = (show: StoredShow & { endingAt: number }) => {
      stopEnding?.();
      const wait = show.endingAt - Date.now();
      if (wait <= 0) {
        endShow(show);
        return;
      }
      stopEnding = ctx.schedule.after(wait, () => {
        if (current?.id === show.id && current.endingAt !== undefined) endShow(current);
      });
    };

    /** Starts, keeps or winds down the show from the connections' live status. */
    const updateShow = (startup = false) => {
      const live = liveNow();
      const stored = current;
      if (live.length > 0) {
        stopEnding?.();
        stopEnding = undefined;
        if (stored === undefined) {
          const known = live.flatMap(({ since }) => (since === undefined ? [] : [since]));
          const show = {
            id: randomUUID(),
            startedAt: known.length > 0 ? Math.min(...known) : Date.now(),
          };
          store(show);
          ctx.emit('stream.showStarted', show);
        } else if (stored.endingAt !== undefined) {
          store({ id: stored.id, startedAt: stored.startedAt });
        }
        return;
      }
      if (stored === undefined) return;
      if (stored.endingAt === undefined) {
        const wait = startup ? Math.max(graceMs(), STARTUP_MS) : graceMs();
        const ending = { ...stored, endingAt: Date.now() + wait, offlineSince: Date.now() };
        store(ending);
        armEnd(ending);
      } else if (stopEnding === undefined) {
        armEnd({ ...stored, endingAt: stored.endingAt });
      }
    };

    providers.onChange(() => {
      ctx.emit('stream.connectionsChanged', {});
      updateShow();
    });
    updateShow(true);

    /** Emits the event under its own name; the event's schema strips `type`. */
    const announce = (event: StreamEvent): void => {
      switch (event.type) {
        case 'online':
          ctx.emit('stream.online', event);
          return;
        case 'offline':
          ctx.emit('stream.offline', event);
          return;
        case 'follow':
          ctx.emit('stream.follow', event);
          return;
        case 'subscription':
          ctx.emit('stream.subscription', event);
          return;
        case 'giftSubscription':
          ctx.emit('stream.giftSubscription', event);
          return;
        case 'raid':
          ctx.emit('stream.raid', event);
          return;
        case 'support':
          ctx.emit('stream.support', event);
          return;
      }
    };

    providers.on('event', (pushed, provider) => {
      const event: StreamEvent = { ...pushed, source: sourceOf(provider.key) };
      const now = Date.now();
      recent = [{ id: randomUUID(), timestamp: now, event }, ...recent].slice(0, RECENT_LIMIT);
      announce(event);
    });

    return {
      rpc: {
        recent: () => recent,
        status: () =>
          Object.fromEntries(providers.list().map(({ key, info }) => [key, fromInfo(info)])),
        show: () =>
          current === undefined
            ? null
            : {
                id: current.id,
                startedAt: current.startedAt,
                live: liveNow().map(({ key }) => key),
              },
        isLive: ({ connection }) =>
          providers.list().some(({ key, info }) => key === connection && fromInfo(info).live),
      },
    };
  },
});
