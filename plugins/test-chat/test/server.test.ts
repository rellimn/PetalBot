import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from '@petalbot/testing';
import plugin from '../src/server.ts';

const start = async () => await createTestHarness(plugin, {});
type Harness = Awaited<ReturnType<typeof start>>;

const handle = (harness: Harness) => {
  const found = harness.provider('chat.platform', 'test:chat');
  if (found === undefined) throw new Error('test:chat is not provided');
  return found;
};
const pushed = async (harness: Harness) => {
  await harness.idle();
  return harness.pushed('chat.platform', 'test:chat');
};

afterEach(() => {
  vi.useRealTimers();
});

describe('test chat', () => {
  it('registers a connection that is not the default', async () => {
    const harness = await start();
    expect(handle(harness).info).toMatchObject({
      displayName: 'Test chat',
      isDefault: false,
      platformLabel: 'Test chat',
      bot: { id: 'test-bot', login: 'testbot' },
    });
    await harness.stop();
  });

  it('say pushes a message with the badges', async () => {
    const harness = await start();
    await harness.call('test-chat.say', {
      login: 'Mia',
      badges: { moderator: true },
      text: '!points',
    });
    const [first] = await pushed(harness);
    expect(first?.name).toBe('message');
    expect(first?.payload).toMatchObject({
      text: '!points',
      fromBot: false,
      user: {
        id: 'test-mia',
        login: 'mia',
        displayName: 'mia',
        badges: { broadcaster: false, moderator: true, vip: false, subscriber: false },
      },
    });
    const lines = await harness.call('test-chat.transcript');
    expect(lines.map((line) => [line.from, line.text])).toEqual([['viewer', '!points']]);
    await harness.stop();
  });

  it('a reply is recorded and echoed as the bot', async () => {
    const harness = await start();
    await harness.call('test-chat.say', { login: 'kim', text: '!points' });
    const [said] = await pushed(harness);
    const answer = await handle(harness).call('reply', {
      to: {
        id: (said?.payload as { id: string }).id,
        user: {
          id: 'test-kim',
          login: 'kim',
          displayName: 'kim',
          badges: { broadcaster: false, moderator: false, vip: false, subscriber: false },
        },
      },
      text: 'You have 0 petals.',
    });
    expect(answer).toMatchObject({ ok: true, delivery: 'native' });
    const echoes = (await pushed(harness)).slice(1);
    expect(echoes[0]?.payload).toMatchObject({
      text: 'You have 0 petals.',
      fromBot: true,
      user: { id: 'test-bot' },
    });
    const lines = await harness.call('test-chat.transcript');
    expect(lines.map((line) => line.from)).toEqual(['viewer', 'bot']);
    await harness.stop();
  });

  it('refuses what Twitch would drop: a repeat within 30 s and over 500 characters', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    const harness = await start();
    await expect(handle(harness).call('send', { text: 'Hi!' })).resolves.toMatchObject({
      ok: true,
    });
    await expect(handle(harness).call('send', { text: 'Hi!' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'message-rejected', cause: 'duplicate' },
    });
    await expect(handle(harness).call('send', { text: 'x'.repeat(501) })).resolves.toMatchObject({
      ok: false,
      error: { code: 'message-rejected' },
    });
    vi.setSystemTime(Date.now() + 31_000);
    await expect(handle(harness).call('send', { text: 'Hi!' })).resolves.toMatchObject({
      ok: true,
    });
    const lines = await harness.call('test-chat.transcript');
    expect(lines.map((line) => [line.from, line.text])).toEqual([
      ['bot', 'Hi!'],
      ['note', 'Twitch would drop this (same as the previous message): Hi!'],
      ['note', `Twitch would drop this (over 500 characters): ${'x'.repeat(40)}...`],
      ['bot', 'Hi!'],
    ]);
    await harness.stop();
  });

  it('finds test viewers and the roster', async () => {
    const harness = await start();
    await expect(handle(harness).call('findUser', { login: 'testmod' })).resolves.toMatchObject({
      ok: true,
      user: { id: 'test-testmod' },
    });
    await expect(handle(harness).call('findUser', { login: 'nobody' })).resolves.toEqual({
      ok: true,
      user: null,
    });
    await harness.call('test-chat.say', { login: 'kim', displayName: 'Kim', text: 'hi' });
    const found = await handle(harness).call('findUsers', { logins: ['kim', 'nobody'] });
    expect(found).toEqual({
      ok: true,
      users: [{ id: 'test-kim', login: 'kim', displayName: 'Kim' }],
    });
    await harness.stop();
  });

  it('viewers present are the recent chatters', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    const harness = await start();
    await harness.call('test-chat.say', { login: 'kim', text: 'hi' });
    await expect(handle(harness).call('presentViewers', {})).resolves.toMatchObject({
      ok: true,
      viewers: [{ id: 'test-kim' }],
    });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await expect(handle(harness).call('presentViewers', {})).resolves.toEqual({
      ok: true,
      viewers: [],
    });
    await harness.stop();
  });

  it('same display name, different logins, different ids', async () => {
    const harness = await start();
    await harness.call('test-chat.say', { login: 'kim1', displayName: 'Kim', text: 'a' });
    await harness.call('test-chat.say', { login: 'kim2', displayName: 'Kim', text: 'b' });
    const ids = (await pushed(harness)).map(
      (push) => (push.payload as { user: { id: string } }).user.id,
    );
    expect(ids).toEqual(['test-kim1', 'test-kim2']);
    await harness.stop();
  });

  it('refuses text over 500 characters', async () => {
    const harness = await start();
    await expect(
      harness.call('test-chat.say', { login: 'kim', text: 'x'.repeat(501) }),
    ).rejects.toThrow();
    await harness.stop();
  });

  it('keeps the last 200 lines and clears them', async () => {
    const harness = await start();
    for (let i = 0; i < 205; i++)
      await harness.call('test-chat.say', { login: 'kim', text: `m${String(i)}` });
    const lines = await harness.call('test-chat.transcript');
    expect(lines).toHaveLength(200);
    expect(lines[0]?.text).toBe('m5');
    await harness.call('test-chat.clear');
    await expect(harness.call('test-chat.transcript')).resolves.toEqual([]);
    await harness.stop();
  });

  it('notes deletes and timeouts', async () => {
    const harness = await start();
    await handle(harness).call('timeout', { userId: 'test-kim', seconds: 60 });
    await handle(harness).call('delete', { messageId: 'm1' });
    const lines = await harness.call('test-chat.transcript');
    expect(lines.map((line) => [line.from, line.text])).toEqual([
      ['note', 'TestBot timed out test-kim for 60 s.'],
      ['note', 'TestBot deleted a message.'],
    ]);
    await harness.stop();
  });
});
