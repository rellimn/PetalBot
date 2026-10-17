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
}

/** How far the platform's clock may be behind the browser's for an echo to still match. */
const CLOCK_SKEW_MS = 5000;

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
  const shown: LocalMessage[] = [];
  for (const call of calls) {
    const { target } = call.input;
    // The panel always sends to a connection; anything else has no place in this list.
    if (!('connection' in target)) continue;
    const { connection } = target;
    if (call.status !== 'failed' && recent.some((message) => isEcho(message, call, connection))) {
      continue;
    }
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
    });
  }
  return shown;
}
