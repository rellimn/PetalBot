/**
 * The sends the Chat widget shows before (or instead of) the platform's echo.
 *
 * `chat.send` answers with the platform's message id; the platform then pushes the message back
 * as `chat.message` (Twitch's echo may also arrive before the answer). Until the echo is in
 * `chat.recent`, the widget shows the send itself, from `api.chat.send.usePending()`.
 */
import type { z } from 'zod';
import type { PendingCall } from '@petalbot/ui-sdk';
import type { RecentMessage, SendResult, chatContract } from './contract.ts';
import { RECENT_LIMIT } from './limits.ts';

export type SendInput = z.input<typeof chatContract.rpc.send.input>;

export interface LocalMessage {
  /** The pending call's id. */
  readonly key: string;
  readonly connection: string;
  readonly text: string;
  /** When it was sent (the browser's clock). */
  readonly timestamp: number;
  readonly state: 'sending' | 'slow' | 'failed';
  /** The bot's display name from its latest message on this connection, if any. */
  readonly author: string | undefined;
  /**
   * The `messageKey` of the newest message shown when it was sent, `null` when the chat was
   * empty, `undefined` when the send wasn't noted (`noteSent`).
   */
  readonly after: string | null | undefined;
}

/** How far the platform's clock may be behind the browser's for an echo to still match. */
const CLOCK_SKEW_MS = 5000;

/** A message's identity in the list (ids are per connection). */
export const messageKey = (message: RecentMessage): string =>
  JSON.stringify([message.source.connection, message.id]);

/** Per send input: the newest message shown when it was sent (see `LocalMessage.after`). */
const sentAfter = new WeakMap<SendInput, string | null>();

/**
 * Notes what the chat showed when `input` is sent, so the send is placed after it: the
 * platform's timestamps and the browser's clock may disagree. Call it with the very object
 * passed to `mutate()`, which `usePending()` hands back as the call's input.
 */
export function noteSent(input: SendInput, recent: readonly RecentMessage[]): void {
  const newest = recent.at(-1);
  sentAfter.set(input, newest === undefined ? null : messageKey(newest));
}

/** Whether `message` is the platform's echo of `call` (sent to `connection`). */
function isEcho(
  message: RecentMessage,
  call: PendingCall<SendInput, SendResult>,
  connection: string,
): boolean {
  if (message.source.connection !== connection) return false;
  // Once the answer names the message, only the id counts (a chat.beforeSend tap may have
  // rewritten the text). Before that, the bot's own message with the same text is the echo.
  if (call.output?.ok === true) return message.id === call.output.messageId;
  return (
    message.fromBot &&
    // The server trims the text before sending, so the echo carries the trimmed one.
    message.text === call.input.text.trim() &&
    message.timestamp >= call.startedAt - CLOCK_SKEW_MS
  );
}

/** The sends still to show: not failed-and-forgotten, and not yet echoed by the platform. */
export function localMessages(
  recent: readonly RecentMessage[],
  calls: readonly PendingCall<SendInput, SendResult>[],
): readonly LocalMessage[] {
  // Each echo stands for one send: the ones the answer names first, then by text, oldest first.
  const claimed = new Set<RecentMessage>();
  const echoed = new Map<string, RecentMessage>();
  const named = calls.filter((call) => call.output?.ok === true);
  const unnamed = calls.filter((call) => call.status === 'pending');
  for (const call of [...named, ...unnamed]) {
    const { target } = call.input;
    if (!('connection' in target)) continue;
    const echo = recent.find(
      (message) => !claimed.has(message) && isEcho(message, call, target.connection),
    );
    if (echo === undefined) continue;
    claimed.add(echo);
    echoed.set(call.id, echo);
  }
  const keys = recent.map(messageKey);
  /** The newest of: what the chat showed at the send, the echoes of earlier sends. */
  const placeAfter = (
    index: number,
    noted: string | null | undefined,
  ): string | null | undefined => {
    let after = noted;
    for (const earlier of calls.slice(0, index)) {
      const echo = echoed.get(earlier.id);
      if (echo === undefined) continue;
      const key = messageKey(echo);
      if (after == null || keys.indexOf(key) > keys.indexOf(after)) after = key;
    }
    return after;
  };
  const shown: LocalMessage[] = [];
  for (const [index, call] of calls.entries()) {
    const { target } = call.input;
    // The panel always sends to a connection; anything else has no place in this list.
    if (!('connection' in target)) continue;
    const { connection } = target;
    if (echoed.has(call.id)) continue;
    // A full list may have pushed the echo out already (a busy chat): once everything it holds
    // is newer than the send, a confirmed send would only come back at the old end.
    const oldest = recent[0];
    if (
      call.status === 'done' &&
      recent.length >= RECENT_LIMIT &&
      oldest !== undefined &&
      oldest.timestamp > call.startedAt
    ) {
      continue;
    }
    const bot = recent.findLast(
      (message) => message.fromBot && message.source.connection === connection,
    );
    shown.push({
      key: call.id,
      connection,
      text: call.input.text.trim(),
      timestamp: call.startedAt,
      state: call.status === 'failed' ? 'failed' : call.slow ? 'slow' : 'sending',
      author: bot?.user.displayName,
      after: placeAfter(index, sentAfter.get(call.input)),
    });
  }
  return shown;
}

export type Shown =
  | { readonly kind: 'recent'; readonly message: RecentMessage }
  | { readonly kind: 'local'; readonly message: LocalMessage };

/**
 * Recent messages in their order, each send right after the message that was newest when it was
 * sent (first when that one has scrolled out: everything left came later). A send that wasn't
 * noted goes by the clock.
 */
export function inOrder(recent: readonly RecentMessage[], local: readonly LocalMessage[]): Shown[] {
  const keys = recent.map(messageKey);
  /** The index in `recent` a send goes after; -1 for first. */
  const slot = (message: LocalMessage): number => {
    if (message.after === undefined) {
      return recent.findLastIndex((item) => item.timestamp <= message.timestamp);
    }
    return message.after === null ? -1 : keys.indexOf(message.after);
  };
  const placed = local.map((message) => ({ message, slot: slot(message) }));
  const shown: Shown[] = placed
    .filter((item) => item.slot === -1)
    .map((item): Shown => ({ kind: 'local', message: item.message }));
  recent.forEach((message, index) => {
    shown.push({ kind: 'recent', message });
    for (const item of placed) {
      if (item.slot === index) shown.push({ kind: 'local', message: item.message });
    }
  });
  return shown;
}
