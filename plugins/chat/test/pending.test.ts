/**
 * Which sends the Chat widget still shows next to `chat.recent`: pure, no DOM.
 */
import { describe, expect, it } from 'vitest';
import type { PendingCall } from '@petalbot/ui-sdk';
import { localMessages, type SendInput } from '../src/pending.ts';
import type { RecentMessage, SendResult } from '../src/contract.ts';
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
});
