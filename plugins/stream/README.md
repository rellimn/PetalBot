# stream

The stream domain: community events from every platform in one shape. Platform plugins
(`twitch`, later others) feed it; consumers (alerts, stats) listen. How the pieces fit:
[docs/plugin-guide.md, section 12](../../docs/plugin-guide.md#12-platforms-and-providers).

Depend on it with `"stream": "^1.0.0"` in `petalbot.dependencies` and
`"@petalbot-plugin/stream": "workspace:*"`, and import the contract from
`@petalbot-plugin/stream/contract`.

## For consumers

Every event carries `source: { platform, connection }`. Users are
`StreamUser { id, login, displayName }`.

| Event                       | Payload besides `source`                                                            |
| --------------------------- | ----------------------------------------------------------------------------------- |
| `stream.online`             | `since?` (start time), `title?`, `category?`                                        |
| `stream.offline`            | none                                                                                |
| `stream.follow`             | `user`                                                                              |
| `stream.subscription`       | `user`, `tier` (1, 2, 3), `months?`, `message?`                                     |
| `stream.giftSubscription`   | `gifter?` (missing: anonymous), `count`, `tier`                                     |
| `stream.raid`               | `from`, `viewers`                                                                   |
| `stream.support`            | `user?` (missing: anonymous), `amount`, `currency` (`EUR`, `bits`, ...), `message?` |
| `stream.showStarted`        | `id`, `startedAt` (no `source`: a show spans every connection)                      |
| `stream.showEnded`          | `id`, `startedAt`, `endedAt`                                                        |
| `stream.connectionsChanged` | none: a connection came, changed or went                                            |

| RPC                             | What it returns                                                                    |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| `stream.recent()`               | The last 30 events since stream started, newest first: `{ id, timestamp, event }`. |
| `stream.status()`               | `{ [connection]: { live, since? } }` for every connection.                         |
| `stream.isLive({ connection })` | Whether that connection is live; `false` for an unknown one.                       |
| `stream.show()`                 | The running show `{ id, startedAt, live: [connection] }`, or `null`.               |

All are queries exposed to the panel (`mod`). Times (`since`, `startedAt`, `endedAt`) are
milliseconds since the epoch, marked as times for flows.

**The show.** Streaming on several platforms at once is one show: it starts when the first
connection goes live and ends when every connection has been offline for the grace period
(setting "Grace period (minutes)", default 10). A platform restarting its stream inside the grace
period, or while another one is live, keeps the show. The show is stored, so a restart keeps it.

## For platform plugins

1. `const conn = ctx.provide('stream.platform', '<platform>:<channel>', { info })`. The key is the
   connection id; `info` is `{ channel, displayName, live?, since? }`: pass `live: true` (and
   `since`) when the stream is already running. No methods yet.
2. `conn.push('event', { type, ... })`, e.g. `{ type: 'follow', user }`. Stream adds `source` from
   the key and emits `stream.<type>` without `type`. Stream doesn't de-duplicate events: the
   platform must (Twitch: by EventSub message id).
3. `conn.update(info)` replaces the info. **The info is the only source of the live status:** on
   every transition, call `update` with `live`/`since` (the platform's start time) besides pushing
   `online`/`offline`, which are events only. The status then survives a restart of `stream`.

A connection exists as long as its provider does, and survives a restart of `stream`.

## Panel

The **Activity** widget (`mod`) shows whether each connection is live and the latest events,
live.

## Flow blocks

Triggers: Stream started (`stream.online`), Stream ended (`offline`), New follower (`follow`), New
subscription (`subscription`), Gifted subscriptions (`giftSubscription`), Raid (`raid`) and Support
(`support`). Each gives `connection` and its payload under its own name (`raid.from` is a Viewer).
Value: Stream is live (`stream.isLive`), whose `connection` defaults to the trigger's. The core
resets variables marked "reset when the stream goes live" once per show (`stream.showStarted`), and
"On a schedule, only while live" runs while a show runs (`stream.show`, grace period included).
Triggers Show started / Show ended give `showStarted.id`, `showStarted.startedAt` (a time) and so
on.
