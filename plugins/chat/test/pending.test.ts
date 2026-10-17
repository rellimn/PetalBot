/**
 * Which sends the Chat widget still shows next to `chat.recent`: pure, no DOM.
 */
import { describe, expect, it } from 'vitest';
import type { PendingCall } from '@petalbot/ui-sdk';
import {
  inOrder,
  localMessages,
  messageKey,
  noteSent,
  type LocalMessage,
  type SendInput,
} from '../src/pending.ts';
import type { RecentMessage, SendResult } from '../src/contract.ts';
import { RECENT_LIMIT } from '../src/limits.ts';
import { message } from './fixtures.ts';

const recent = (id: string, overrides: Partial<RecentMessage> = {}): RecentMessage => ({
  ...message(id),
  deleted: false,
  ...overrides,
});

const call = (
  overrides: Partial<PendingCall<SendInput, SendResult>> = {},
): PendingCall<SendInput, SendResult> => ({
  id: 'p1',
  input: { target: { connection: 'twitch:robin' }, text: 'hello' },
  startedAt: 10_000,
  status: 'pending',
  slow: false,
  ...overrides,
});

describe('localMessages', () => {
  it('shows a pending send', () => {
    expect(localMessages([], [call()])).toEqual([
      {
        key: 'p1',
        connection: 'twitch:robin',
        text: 'hello',
        timestamp: 10_000,
        state: 'sending',
        author: undefined,
      },
    ]);
  });

  it('marks a slow send', () => {
    expect(localMessages([], [call({ slow: true })]).map((local) => local.state)).toEqual(['slow']);
  });

  it('shows a message once when the echo beats the answer', () => {
    const echo = recent('m9', { text: 'hello', fromBot: true, timestamp: 10_050 });
    expect(localMessages([echo], [call()])).toEqual([]);
  });

  it('does not take a viewer message or an old bot message for the echo', () => {
    const viewerSaid = recent('m1', { text: 'hello', timestamp: 10_050 });
    const oldBot = recent('m2', { text: 'hello', fromBot: true, timestamp: 1_000 });
    expect(localMessages([viewerSaid, oldBot], [call()])).toHaveLength(1);
  });

  it('hides the pending message by id once the answer names it', () => {
    // A chat.beforeSend tap rewrote the text, so only the id matches.
    const echo = recent('m9', { text: 'hello [filtered]', fromBot: true, timestamp: 10_050 });
    const done = call({ status: 'done', output: { ok: true, messageId: 'm9' } });
    expect(localMessages([echo], [done])).toEqual([]);
    expect(localMessages([], [done]).map((local) => local.state)).toEqual(['sending']);
  });

  it('keeps a failed send even when the same text was echoed before', () => {
    const earlier = recent('m1', { text: 'hello', fromBot: true, timestamp: 10_050 });
    const failed = call({
      status: 'failed',
      output: {
        ok: false,
        reason: 'platform-error',
        error: { code: 'message-rejected', cause: 'duplicate' },
      },
    });
    expect(localMessages([earlier], [failed]).map((local) => local.state)).toEqual(['failed']);
  });

  it("takes the author from the bot's latest message on the connection", () => {
    const bot = recent('m1', {
      fromBot: true,
      user: { ...message('m1').user, displayName: 'PetalBot' },
    });
    expect(localMessages([bot], [call()]).map((local) => local.author)).toEqual(['PetalBot']);
  });

  it('skips sends to a platform instead of a connection', () => {
    expect(
      localMessages([], [call({ input: { target: { platform: 'twitch' }, text: 'hello' } })]),
    ).toEqual([]);
  });

  it('matches the echo of a text the server trimmed', () => {
    const echo = recent('m9', { text: 'hello', fromBot: true, timestamp: 10_050 });
    const padded = call({ input: { target: { connection: 'twitch:robin' }, text: ' hello ' } });
    expect(localMessages([echo], [padded])).toEqual([]);
    expect(localMessages([], [padded]).map((local) => local.text)).toEqual(['hello']);
  });

  it('hides a done send once its echo has scrolled out of a full list', () => {
    const full = Array.from({ length: RECENT_LIMIT }, (_, n) =>
      recent(`m${String(n)}`, { timestamp: 20_000 + n }),
    );
    const done = call({ status: 'done', output: { ok: true, messageId: 'gone' } });
    expect(localMessages(full, [done])).toEqual([]);
    // A list that isn't full still holds everything since the send: the echo is just late.
    expect(localMessages(full.slice(1), [done])).toHaveLength(1);
  });

  it('lets one echo stand for one send of the same text only', () => {
    const echo = recent('m9', { text: 'hello', fromBot: true, timestamp: 10_050 });
    const first = call({ id: 'p1' });
    const second = call({ id: 'p2', startedAt: 10_010 });
    expect(localMessages([echo], [first, second]).map((local) => local.key)).toEqual(['p2']);
  });

  it('keeps an echo matched by id away from a later send of the same text', () => {
    const echo = recent('m9', { text: 'hello', fromBot: true, timestamp: 10_050 });
    const done = call({ id: 'p1', status: 'done', output: { ok: true, messageId: 'm9' } });
    const again = call({ id: 'p2', startedAt: 10_010 });
    expect(localMessages([echo], [again, done]).map((local) => local.key)).toEqual(['p2']);
  });

  it("places a send after the echoes of this tab's earlier sends", () => {
    const echo = recent('m9', { text: 'gg', fromBot: true, timestamp: 10_050 });
    const first: SendInput = { target: { connection: 'twitch:robin' }, text: 'gg' };
    const second: SendInput = { target: { connection: 'twitch:robin' }, text: 'gg' };
    noteSent(first, []);
    noteSent(second, []);
    const shown = localMessages(
      [echo],
      [call({ id: 'p1', input: first }), call({ id: 'p2', input: second, startedAt: 10_010 })],
    );
    expect(shown.map((local) => [local.key, local.after])).toEqual([['p2', messageKey(echo)]]);
  });

  it('remembers the newest message at the send', () => {
    const input: SendInput = { target: { connection: 'twitch:robin' }, text: 'hello' };
    noteSent(input, [recent('m1'), recent('m2')]);
    expect(localMessages([], [call({ input })]).map((local) => local.after)).toEqual([
      messageKey(recent('m2')),
    ]);
    const first: SendInput = { target: { connection: 'twitch:robin' }, text: 'first' };
    noteSent(first, []);
    expect(localMessages([], [call({ input: first })]).map((local) => local.after)).toEqual([null]);
    expect(localMessages([], [call()]).map((local) => local.after)).toEqual([undefined]);
  });
});

describe('inOrder', () => {
  const local = (key: string, overrides: Partial<LocalMessage> = {}): LocalMessage => ({
    key,
    connection: 'twitch:robin',
    text: key,
    timestamp: 10_000,
    state: 'sending',
    author: undefined,
    after: undefined,
    ...overrides,
  });
  const keys = (shown: ReturnType<typeof inOrder>) =>
    shown.map((item) => (item.kind === 'local' ? item.message.key : item.message.id));

  it('places a send right after the newest message at the send, whatever the clocks say', () => {
    // The platform's clock runs ahead: m1 was there before the send, m2 came after it.
    const m1 = recent('m1', { timestamp: 50_000 });
    const m2 = recent('m2', { timestamp: 9_000 });
    expect(keys(inOrder([m1, m2], [local('p1', { after: messageKey(m1) })]))).toEqual([
      'm1',
      'p1',
      'm2',
    ]);
  });

  it('keeps sends after the same message in the order they were sent', () => {
    const m1 = recent('m1');
    const after = messageKey(m1);
    expect(keys(inOrder([m1], [local('p1', { after }), local('p2', { after })]))).toEqual([
      'm1',
      'p1',
      'p2',
    ]);
  });

  it('places a send first when the chat was empty or its anchor has scrolled out', () => {
    const m5 = recent('m5');
    expect(keys(inOrder([m5], [local('p1', { after: null })]))).toEqual(['p1', 'm5']);
    expect(keys(inOrder([m5], [local('p2', { after: messageKey(recent('gone')) })]))).toEqual([
      'p2',
      'm5',
    ]);
  });

  it('falls back to the clock for a send it did not see', () => {
    const early = recent('m1', { timestamp: 5_000 });
    const late = recent('m2', { timestamp: 20_000 });
    expect(keys(inOrder([early, late], [local('p1')]))).toEqual(['m1', 'p1', 'm2']);
  });
});
