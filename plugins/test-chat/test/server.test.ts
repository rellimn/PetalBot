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

  it('say keeps the typed case as the display name', async () => {
    const harness = await start();
    await harness.call('test-chat.say', {
      login: 'TestViewer',
      displayName: 'TestViewer',
      text: 'hi',
    });
    const [first] = await pushed(harness);
    expect(first?.payload).toMatchObject({
      user: { login: 'testviewer', displayName: 'TestViewer' },
    });
    await harness.stop();
  });

  it('delete of a viewer line pushes messageDeleted and notes it', async () => {
    const harness = await start();
    await harness.call('test-chat.say', { login: 'kim', displayName: 'Kim', text: 'oops' });
    const [said] = await pushed(harness);
    const messageId = (said?.payload as { id: string }).id;
    await expect(handle(harness).call('delete', { messageId })).resolves.toEqual({ ok: true });
    const pushes = await pushed(harness);
    expect(pushes.at(-1)).toMatchObject({ name: 'messageDeleted', payload: { messageId } });
    const lines = await harness.call('test-chat.transcript');
    expect(lines.at(-1)).toMatchObject({
      from: 'note',
      text: "TestBot deleted Kim's message: oops",
    });
    expect(lines.find((line) => line.id === messageId)).toMatchObject({ deleted: true });
    await harness.stop();
  });

  it('delete of a bot line works', async () => {
    const harness = await start();
    const sent = await handle(harness).call('send', { text: 'Hello' });
    if (!sent.ok) throw new Error('send failed');
    await expect(handle(harness).call('delete', { messageId: sent.messageId })).resolves.toEqual({
      ok: true,
    });
    const lines = await harness.call('test-chat.transcript');
    expect(lines.at(-1)?.text).toBe("TestBot deleted TestBot's message: Hello");
    await harness.stop();
  });

  it('delete of an unknown id fails with message-not-found', async () => {
    const harness = await start();
    await expect(handle(harness).call('delete', { messageId: 'm1' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'message-not-found' },
    });
    await harness.stop();
  });

  it('timeout of an unknown user fails with user-not-found', async () => {
    const harness = await start();
    await expect(
      handle(harness).call('timeout', { userId: 'test-nobody', seconds: 60 }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'user-not-found' } });
    await harness.stop();
  });

  it('timeout notes the display name, not the id', async () => {
    const harness = await start();
    await harness.call('test-chat.say', { login: 'kim', displayName: 'Kim', text: 'hi' });
    await expect(
      handle(harness).call('timeout', { userId: 'test-kim', seconds: 60 }),
    ).resolves.toEqual({ ok: true });
    const lines = await harness.call('test-chat.transcript');
    expect(lines.at(-1)).toMatchObject({ from: 'note', text: 'TestBot timed out Kim for 1 min.' });
    await harness.stop();
  });

  it("a timed-out viewer's say fails with viewer-timed-out and pushes nothing", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    const harness = await start();
    await handle(harness).call('timeout', { userId: 'test-testviewer', seconds: 60 });
    vi.setSystemTime(Date.now() + 15_000);
    const said = await harness.call('test-chat.say', { login: 'testviewer', text: 'hi' });
    expect(said).toMatchObject({
      ok: false,
      error: { code: 'viewer-timed-out', secondsLeft: 45 },
      message: 'testviewer is timed out for another 45 seconds',
    });
    expect(await pushed(harness)).toEqual([]);
    await harness.stop();
  });

  it('after the timeout ends the viewer can chat again', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    const harness = await start();
    await handle(harness).call('timeout', { userId: 'test-testviewer', seconds: 60 });
    vi.setSystemTime(Date.now() + 60_000);
    const said = await harness.call('test-chat.say', { login: 'testviewer', text: 'hi' });
    expect(said).toMatchObject({ ok: true });
    expect(await pushed(harness)).toHaveLength(1);
    await harness.stop();
  });

  it('the reply echo carries replyTo', async () => {
    const harness = await start();
    await harness.call('test-chat.say', { login: 'kim', displayName: 'Kim', text: '!points' });
    const [said] = await pushed(harness);
    const id = (said?.payload as { id: string }).id;
    await handle(harness).call('reply', {
      to: {
        id,
        user: {
          id: 'test-kim',
          login: 'kim',
          displayName: 'Kim',
          badges: { broadcaster: false, moderator: false, vip: false, subscriber: false },
        },
      },
      text: 'You have 0 petals.',
    });
    const echo = (await pushed(harness)).at(-1);
    expect(echo?.payload).toMatchObject({
      replyTo: {
        id,
        text: '!points',
        user: { id: 'test-kim', login: 'kim', displayName: 'Kim' },
      },
    });
    await harness.stop();
  });
});
