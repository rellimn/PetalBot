/**
 * The stream domain: community events (follows, subscriptions, raids, support, going live) from
 * every platform, in one shape.
 *
 * Consumers listen to `stream.*` events. Platform plugins provide `stream.platform` once per
 * connection, keyed by its connection id, and push events in through it.
 *
 * Runs everywhere (server, panel, other plugins), so it imports only zod and @petalbot/sdk.
 * Guide: docs/plugin-guide.md#12-platforms-and-providers.
 */
import { z } from 'zod';
import { ConnectionId, PlatformUser, Source, defineContract, time } from '@petalbot/sdk';

export const StreamUser = PlatformUser;
export type StreamUser = z.output<typeof StreamUser>;

/** 1, 2 or 3 on Twitch (its 1000, 2000, 3000). */
const Tier = z.number().int().min(1);

// Each event's own fields; the events add `source`, the platform's pushes don't carry it.
const OnlineFields = z.object({
  /** When the stream started (milliseconds since the epoch), if the platform tells. */
  since: time().optional(),
  title: z.string().optional(),
  category: z.string().optional(),
});
const OfflineFields = z.object({});
const FollowFields = z.object({ user: StreamUser });
const SubscriptionFields = z.object({
  user: StreamUser,
  tier: Tier,
  /** Total months, when the platform tells (resubscriptions). */
  months: z.number().int().min(1).optional(),
  message: z.string().optional(),
});
const GiftSubscriptionFields = z.object({
  /** Missing for anonymous gifts. */
  gifter: StreamUser.optional(),
  count: z.number().int().min(1),
  tier: Tier,
});
const RaidFields = z.object({ from: StreamUser, viewers: z.number().int().min(0) });
const SupportFields = z.object({
  /** Missing for anonymous support. */
  user: StreamUser.optional(),
  amount: z.number().positive(),
  /** An ISO code (`EUR`) or a platform currency (`bits`). */
  currency: z.string().min(1),
  message: z.string().optional(),
});

const withSource = { source: Source };
const Online = OnlineFields.extend(withSource);
const Offline = OfflineFields.extend(withSource);
const Follow = FollowFields.extend(withSource);
const Subscription = SubscriptionFields.extend(withSource);
const GiftSubscription = GiftSubscriptionFields.extend(withSource);
const Raid = RaidFields.extend(withSource);
const Support = SupportFields.extend(withSource);

/** One event, by `type`, as it is buffered (with its source). */
export const StreamEvent = z.discriminatedUnion('type', [
  Online.extend({ type: z.literal('online') }),
  Offline.extend({ type: z.literal('offline') }),
  Follow.extend({ type: z.literal('follow') }),
  Subscription.extend({ type: z.literal('subscription') }),
  GiftSubscription.extend({ type: z.literal('giftSubscription') }),
  Raid.extend({ type: z.literal('raid') }),
  Support.extend({ type: z.literal('support') }),
]);
export type StreamEvent = z.output<typeof StreamEvent>;

/** What a platform pushes: one event, by `type`; stream adds `source` from the provider's key. */
export const InboundStreamEvent = z.discriminatedUnion('type', [
  OnlineFields.extend({ type: z.literal('online') }),
  OfflineFields.extend({ type: z.literal('offline') }),
  FollowFields.extend({ type: z.literal('follow') }),
  SubscriptionFields.extend({ type: z.literal('subscription') }),
  GiftSubscriptionFields.extend({ type: z.literal('giftSubscription') }),
  RaidFields.extend({ type: z.literal('raid') }),
  SupportFields.extend({ type: z.literal('support') }),
]);
export type InboundStreamEvent = z.input<typeof InboundStreamEvent>;

/** One entry of `stream.recent`. */
export const Activity = z.object({
  id: z.string(),
  /** Milliseconds since the epoch, when the event arrived. */
  timestamp: z.number().int(),
  event: StreamEvent,
});
export type Activity = z.output<typeof Activity>;

/** What a platform registers its connection with (the `info` of `stream.platform`). */
export const StreamConnectionInfo = z.object({
  channel: z.string().min(1),
  displayName: z.string().min(1),
  /** Whether the stream is live right now, so no `online` push is needed to say so. */
  live: z.boolean().default(false),
  /** Since when it is live (milliseconds since the epoch). */
  since: time().optional(),
});

export const ConnectionStatus = z.object({
  live: z.boolean(),
  since: time().optional(),
});

/**
 * One show: from the first connection going live until every connection has been offline for
 * the grace period. Several platforms streaming at once are one show.
 */
export const Show = z.object({
  id: z.string(),
  startedAt: time(),
  /** The connections live right now (empty during the grace period). */
  live: z.array(ConnectionId),
});
export type Show = z.output<typeof Show>;
export type ConnectionStatus = z.output<typeof ConnectionStatus>;

const expose = ['panel'] as const;

export const streamContract = defineContract({
  id: 'stream',
  version: '2.3.0',

  settings: z.object({
    graceMinutes: z.number().int().min(0).max(120).default(10).meta({
      title: 'Grace period',
      unit: 'min',
      description: 'A show ends when every connection has been offline this long.',
    }),
  }),

  events: {
    online: {
      schema: Online,
      expose,
      flow: { label: 'Stream started', group: 'stream', description: 'The stream went live.' },
    },
    offline: {
      schema: Offline,
      expose,
      flow: { label: 'Stream ended', group: 'stream', description: 'The stream ended.' },
    },
    follow: {
      schema: Follow,
      expose,
      flow: {
        label: 'New follower',
        group: 'stream',
        description: 'Someone followed the channel.',
      },
    },
    subscription: {
      schema: Subscription,
      expose,
      flow: { label: 'New subscription', group: 'stream', description: 'Someone subscribed.' },
    },
    giftSubscription: {
      schema: GiftSubscription,
      expose,
      flow: {
        label: 'Gifted subscriptions',
        group: 'stream',
        description: 'Someone gifted subscriptions.',
      },
    },
    raid: {
      schema: Raid,
      expose,
      flow: {
        label: 'Raid',
        group: 'stream',
        description: 'Another channel raided the stream.',
      },
    },
    support: {
      schema: Support,
      expose,
      flow: {
        label: 'Support (bits, donations)',
        group: 'stream',
        description: 'Someone supported the stream with bits or a donation.',
      },
    },
    showStarted: {
      schema: z.object({ id: z.string(), startedAt: time() }),
      expose,
      flow: {
        label: 'Show started',
        group: 'stream',
        description: "A stream session began (short drops don't count).",
      },
    },
    showEnded: {
      schema: z.object({ id: z.string(), startedAt: time(), endedAt: time() }),
      expose,
      flow: { label: 'Show ended', group: 'stream', description: 'A stream session ended.' },
    },
    /** A connection was registered, replaced or went away. */
    connectionsChanged: { schema: z.object({}), expose },
  },

  rpc: {
    /** The last 30 events since stream started, newest first. */
    recent: { kind: 'query', output: z.array(Activity), expose: { panel: 'mod' } },
    /** Per registered connection: is it live? */
    status: {
      kind: 'query',
      output: z.record(ConnectionId, ConnectionStatus),
      expose: { panel: 'mod' },
    },
    /** The running show (also during its grace period), or null. */
    show: { kind: 'query', output: Show.nullable(), expose: { panel: 'mod' } },
    /** Whether one connection is live right now; false for an unknown connection. */
    isLive: {
      kind: 'query',
      input: z.object({ connection: ConnectionId }),
      output: z.boolean(),
      expose: { panel: 'mod' },
      flow: {
        label: 'Stream is live',
        group: 'stream',
        description: 'Whether the stream is live right now.',
      },
    },
  },

  providers: {
    /**
     * One per connection, keyed by its id (`twitch:robin`). No methods yet: outbound stream
     * operations go here.
     */
    platform: {
      key: ConnectionId,
      info: StreamConnectionInfo,
      inbound: { event: InboundStreamEvent },
    },
  },

  widgets: {
    activity: {},
  },
});
