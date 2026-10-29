import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppCredentialsError, TwitchRequestError } from '../src/twitch-client.ts';
import { bot } from './fake-client.ts';
import { recordingLogger, startTwitch, type StartOptions } from './helpers.ts';

const KEY = 'twitch:robin';
const viewer = { id: '7', login: 'viewer', displayName: 'Viewer' };
const badges = { broadcaster: false, moderator: false, vip: false, subscriber: false };

afterEach(() => {
  vi.useRealTimers();
});

/** Both accounts connected; returns the chat provider's handle. */
async function startChat(options: StartOptions = {}) {
  const started = await startTwitch({ accounts: ['broadcaster', 'bot'], ...options });
  await started.harness.call('twitch.status');
  const handle = started.harness.provider('chat.platform', KEY);
  if (!handle) throw new Error('chat.platform was not provided');
  const sends = () => started.fake.last().calls.filter((call) => call.method === 'sendMessage');
  return { ...started, handle, sends };
}

describe('chat provider', () => {
  it('registers the channel as the default connection with every capability', async () => {
    const { handle, harness } = await startChat();
    expect(handle.info).toEqual({
      channel: 'robin',
      displayName: 'Robin',
      isDefault: true,
      platformLabel: 'Twitch',
      accent: '#9146ff',
      bot: { id: '2', login: 'petalbot', displayName: 'PetalBot' },
    });
    expect([...handle.methods].sort()).toEqual([
      'delete',
      'findUser',
      'findUsers',
      'presentViewers',
      'reply',
      'send',
      'timeout',
    ]);
    await harness.stop();
  });

  it('sends as the bot', async () => {
    const { handle, harness, sends } = await startChat();
    expect(await handle.call('send', { text: 'hi' })).toEqual({ ok: true, messageId: 'm1' });
    expect(sends()).toEqual([
      { method: 'sendMessage', input: { broadcasterId: '1', botId: '2', text: 'hi' } },
    ]);
    await harness.stop();
  });

  it('replies natively', async () => {
    const { handle, harness, sends } = await startChat();
    const to = { id: 'p', user: { ...viewer, badges } };
    expect(await handle.call('reply', { to, text: 'hey' })).toEqual({
      ok: true,
      messageId: 'm1',
      delivery: 'native',
    });
    expect(sends()[0]?.input).toEqual({
      broadcasterId: '1',
      botId: '2',
      text: 'hey',
      replyTo: 'p',
    });
    await harness.stop();
  });

  it('a reply to an unknown message is message-not-found', async () => {
    const { handle, harness } = await startChat({
      defaults: {
        send: () =>
          Promise.reject(
            new TwitchRequestError(400, 'The ID in reply_parent_message_id is not valid.'),
          ),
      },
    });
    const to = { id: 'gone', user: { ...viewer, badges } };
    expect(await handle.call('reply', { to, text: 'hey' })).toMatchObject({
      ok: false,
      error: { code: 'message-not-found', messageId: 'gone' },
    });
    await harness.stop();
  });

  it('a rate-limit drop pauses sending and answers rate-limited', async () => {
    const { handle, harness, sends } = await startChat({
      defaults: {
        send: () => Promise.resolve({ sent: false, code: 'msg_ratelimit', message: 'Slow down' }),
      },
    });
    expect(await handle.call('send', { text: 'a' })).toMatchObject({
      ok: false,
      reason: 'rate-limited',
    });
    // Paused for 30 s, more than the 10 s a send may wait: refused without calling Twitch.
    expect(await handle.call('send', { text: 'b' })).toMatchObject({ reason: 'rate-limited' });
    expect(sends()).toHaveLength(1);
    await harness.stop();
  });

  it('other drops are message-rejected', async () => {
    const { handle, harness } = await startChat({
      defaults: {
        send: () => Promise.resolve({ sent: false, code: 'msg_duplicate', message: 'Duplicate' }),
      },
    });
    expect(await handle.call('send', { text: 'a' })).toMatchObject({
      ok: false,
      reason: 'platform-error',
      error: { code: 'message-rejected', cause: 'duplicate' },
      message: 'msg_duplicate: Duplicate',
    });
    await harness.stop();
  });

  it('a drop for another reason has no cause', async () => {
    const { handle, harness } = await startChat({
      defaults: {
        send: () => Promise.resolve({ sent: false, code: 'msg_banned', message: 'Banned' }),
      },
    });
    const result = await handle.call('send', { text: 'a' });
    expect(result).toMatchObject({ error: { code: 'message-rejected' } });
    expect(result).not.toHaveProperty('error.cause');
    await harness.stop();
  });

  it('a 429 pauses sending and answers rate-limited', async () => {
    const tooFast = () => Promise.reject(new TwitchRequestError(429, 'Too Many Requests'));
    const { handle, harness, sends } = await startChat({ defaults: { send: tooFast } });
    expect(await handle.call('send', { text: 'a' })).toMatchObject({
      ok: false,
      reason: 'rate-limited',
      message: 'Too Many Requests',
    });
    expect(
      await handle.call('reply', {
        to: { id: 'p', user: { ...viewer, badges } },
        text: 'b',
      }),
    ).toMatchObject({ reason: 'rate-limited' });
    expect(sends()).toHaveLength(1);
    await harness.stop();
  });

  it('logs what Twitch answered for a failed send', async () => {
    const logger = recordingLogger();
    const { fake, handle, harness } = await startChat({
      logger,
      defaults: {
        send: () => Promise.resolve({ sent: false, code: 'msg_duplicate', message: 'Duplicate' }),
      },
    });
    await handle.call('send', { text: 'a' });
    fake.last().send = () => Promise.reject(new TwitchRequestError(500, 'Twitch is down'));
    await handle.call('send', { text: 'b' });
    const warnings = logger.lines.filter((line) => line.startsWith('warn'));
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('msg_duplicate');
    expect(warnings[1]).toContain('Twitch is down');
    await harness.stop();
  });

  it('rejected app credentials are a provider error that says so', async () => {
    const { fake, handle, harness } = await startChat();
    fake.last().send = () => Promise.reject(new AppCredentialsError());
    expect(await handle.call('send', { text: 'a' })).toMatchObject({
      reason: 'platform-error',
      error: { code: 'provider-error', connection: KEY, capability: 'send' },
      message: 'Twitch rejected the client ID or secret',
    });
    await harness.stop();
  });

  it('a plain bot sends at most one message per 1.5 s', async () => {
    const { handle, harness, sends } = await startChat();
    vi.useFakeTimers({ now: Date.now(), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const both = Promise.all([
      handle.call('send', { text: 'a' }),
      handle.call('send', { text: 'b' }),
    ]);
    await vi.advanceTimersByTimeAsync(1499);
    expect(sends()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sends()).toHaveLength(2);
    await both;
    vi.useRealTimers();
    await harness.stop();
  });

  it('a moderator bot is not spaced', async () => {
    const { handle, harness, sends } = await startChat({
      defaults: { role: () => Promise.resolve('moderator') },
    });
    vi.useFakeTimers({ now: Date.now(), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await Promise.all([handle.call('send', { text: 'a' }), handle.call('send', { text: 'b' })]);
    expect(sends()).toHaveLength(2);
    vi.useRealTimers();
    expect(await harness.call('twitch.status')).toMatchObject({ botRole: 'moderator' });
    await harness.stop();
  });

  it("the bot's role events resize the limiter and emit connectionChanged", async () => {
    const { fake, handle, harness, sends } = await startChat();
    expect(await harness.call('twitch.status')).toMatchObject({ botRole: 'none' });
    const changes = () => harness.events.filter((e) => e.name === 'twitch.connectionChanged');
    const before = changes().length;
    fake.last().handlers().roleChanged({ userId: '99', role: 'moderator', added: true });
    expect(changes()).toHaveLength(before);
    expect(await harness.call('twitch.status')).toMatchObject({ botRole: 'none' });

    fake.last().handlers().roleChanged({ userId: bot.id, role: 'vip', added: true });
    await harness.idle();
    expect(changes()).toHaveLength(before + 1);
    expect(await harness.call('twitch.status')).toMatchObject({ botRole: 'vip' });
    vi.useFakeTimers({ now: Date.now(), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await Promise.all([handle.call('send', { text: 'a' }), handle.call('send', { text: 'b' })]);
    expect(sends()).toHaveLength(2);
    vi.useRealTimers();

    fake.last().handlers().roleChanged({ userId: bot.id, role: 'moderator', added: true });
    fake.last().handlers().roleChanged({ userId: bot.id, role: 'vip', added: false });
    expect(await harness.call('twitch.status')).toMatchObject({ botRole: 'moderator' });
    fake.last().handlers().roleChanged({ userId: bot.id, role: 'moderator', added: false });
    expect(await harness.call('twitch.status')).toMatchObject({ botRole: 'none' });
    await harness.stop();
  });

  it('maps Twitch errors of delete and timeout', async () => {
    const { fake, handle, harness } = await startChat();
    const client = fake.last();
    const failWith = (status: number) => () =>
      Promise.reject(new TwitchRequestError(status, 'Twitch says no'));

    client.delete = failWith(404);
    expect(await handle.call('delete', { messageId: 'x' })).toMatchObject({
      error: { code: 'message-not-found', messageId: 'x' },
    });
    client.delete = failWith(403);
    expect(await handle.call('delete', { messageId: 'x' })).toMatchObject({
      reason: 'forbidden',
      error: { code: 'permission-denied' },
    });
    client.delete = failWith(500);
    expect(await handle.call('delete', { messageId: 'x' })).toMatchObject({
      reason: 'platform-error',
      error: { code: 'provider-error', connection: KEY, capability: 'delete' },
      message: 'Twitch says no',
    });
    client.timeout = failWith(404);
    expect(await handle.call('timeout', { userId: '7', seconds: 60 })).toMatchObject({
      error: { code: 'user-not-found', userId: '7' },
    });
    client.timeout = failWith(401);
    expect(await handle.call('timeout', { userId: '7', seconds: 60 })).toMatchObject({
      error: { code: 'permission-denied' },
    });
    await harness.stop();
  });

  it('deletes and times out as the bot', async () => {
    const { fake, handle, harness } = await startChat();
    expect(await handle.call('delete', { messageId: 'x' })).toEqual({ ok: true });
    expect(await handle.call('timeout', { userId: '7', seconds: 60, reason: 'spam' })).toEqual({
      ok: true,
    });
    expect(fake.last().calls).toContainEqual({
      method: 'timeoutUser',
      input: { broadcasterId: '1', botId: '2', userId: '7', seconds: 60, reason: 'spam' },
    });
    await harness.stop();
  });

  it('pushes chat messages and deletions', async () => {
    const { fake, harness } = await startChat();
    expect(fake.last().listenUsers).toEqual({ broadcasterId: '1', botId: '2' });
    const handlers = fake.last().handlers();
    handlers.chatMessage({ messageId: 'a', user: bot, text: 'beep', badges: [] });
    handlers.chatMessage({ messageId: 'b', user: viewer, text: 'hi', badges: ['vip'] });
    handlers.chatMessageDeleted({ messageId: 'b' });
    await harness.idle();
    expect(harness.pushed('chat.platform', KEY)).toEqual([
      {
        name: 'message',
        payload: expect.objectContaining({ id: 'a', fromBot: true, text: 'beep' }) as unknown,
      },
      {
        name: 'message',
        payload: expect.objectContaining({
          id: 'b',
          fromBot: false,
          user: { ...viewer, badges: { ...badges, vip: true } },
        }) as unknown,
      },
      { name: 'messageDeleted', payload: { messageId: 'b' } },
    ]);
    await harness.stop();
  });
});

describe('finding users', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const lookups = (fake: Awaited<ReturnType<typeof startChat>>['fake']) =>
    fake.last().calls.filter((call) => call.method === 'getUserByLogin');

  it('looks users up by login', async () => {
    const { fake, handle, harness } = await startChat();
    fake.last().findUser = () => Promise.resolve(viewer);
    expect(await handle.call('findUser', { login: 'viewer' })).toEqual({ ok: true, user: viewer });
    expect(lookups(fake)).toEqual([{ method: 'getUserByLogin', input: 'viewer' }]);
    await harness.stop();
  });

  it('caches hits and misses', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { fake, handle, harness } = await startChat();
    fake.last().findUser = (login) => Promise.resolve(login === 'viewer' ? viewer : null);
    await handle.call('findUser', { login: 'viewer' });
    await handle.call('findUser', { login: 'viewer' });
    expect(await handle.call('findUser', { login: 'nobody' })).toEqual({ ok: true, user: null });
    await handle.call('findUser', { login: 'nobody' });
    expect(lookups(fake)).toHaveLength(2);
    vi.setSystemTime(1_000_000 + 61_000);
    await handle.call('findUser', { login: 'nobody' });
    await handle.call('findUser', { login: 'viewer' });
    expect(lookups(fake)).toHaveLength(3);
    vi.setSystemTime(1_000_000 + 11 * 60_000);
    await handle.call('findUser', { login: 'viewer' });
    expect(lookups(fake)).toHaveLength(4);
    await harness.stop();
  });

  it('does not cache failures', async () => {
    const { fake, handle, harness } = await startChat();
    const client = fake.last();
    client.findUser = () => Promise.reject(new TwitchRequestError(500, 'Twitch says no'));
    expect(await handle.call('findUser', { login: 'viewer' })).toMatchObject({
      error: { code: 'provider-error', capability: 'findUser' },
    });
    client.findUser = () => Promise.resolve(viewer);
    expect(await handle.call('findUser', { login: 'viewer' })).toEqual({ ok: true, user: viewer });
    expect(lookups(fake)).toHaveLength(2);
    await harness.stop();
  });

  it('answers not found for names that cannot be Twitch logins, without asking', async () => {
    const { fake, handle, harness } = await startChat();
    fake.last().findUser = () => Promise.reject(new TwitchRequestError(400, 'Invalid login names'));
    for (const login of ['robin.', 'ロビン', 'a'.repeat(26)]) {
      expect(await handle.call('findUser', { login })).toEqual({ ok: true, user: null });
    }
    expect(lookups(fake)).toEqual([]);
    await harness.stop();
  });
});

describe('viewers in chat', () => {
  const kiwi = { id: '8', login: 'kiwi', displayName: 'Kiwi' };

  it('presentViewers marks subscribers and caches the list', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { fake, handle, harness } = await startChat();
    fake.last().chatters = () => Promise.resolve([viewer, kiwi]);
    fake.last().subscriberIds = () => Promise.resolve(['8']);
    expect(await handle.call('presentViewers', {})).toEqual({
      ok: true,
      viewers: [
        { ...viewer, subscriber: false },
        { ...kiwi, subscriber: true },
      ],
    });
    await handle.call('presentViewers', {});
    const subs = () => fake.last().calls.filter((call) => call.method === 'getSubscriberIds');
    expect(subs()).toEqual([{ method: 'getSubscriberIds', input: '1' }]);
    expect(fake.last().calls.filter((call) => call.method === 'getChatters')).toEqual([
      { method: 'getChatters', input: { broadcasterId: '1', botId: '2' } },
      { method: 'getChatters', input: { broadcasterId: '1', botId: '2' } },
    ]);
    vi.setSystemTime(1_000_000 + 31 * 60_000);
    await handle.call('presentViewers', {});
    expect(subs()).toHaveLength(2);
    await harness.stop();
  });

  it('presentViewers leaves subscriber out when the list fails', async () => {
    const logger = recordingLogger();
    const { fake, handle, harness } = await startChat({ logger });
    fake.last().chatters = () => Promise.resolve([viewer]);
    fake.last().subscriberIds = () => Promise.reject(new TwitchRequestError(500, 'down'));
    expect(await handle.call('presentViewers', {})).toEqual({ ok: true, viewers: [viewer] });
    expect(logger.lines.some((line) => line.startsWith('warn'))).toBe(true);
    await harness.stop();
  });

  it('presentViewers is permission-denied without the scope', async () => {
    const { fake, handle, harness } = await startChat();
    fake.last().chatters = () => Promise.reject(new TwitchRequestError(403, 'missing scope'));
    expect(await handle.call('presentViewers', {})).toMatchObject({
      ok: false,
      error: { code: 'permission-denied' },
    });
    await harness.stop();
  });

  it('findUsers looks up valid logins in one call and caches them', async () => {
    const { fake, handle, harness } = await startChat();
    fake.last().findUsers = () => Promise.resolve([viewer]);
    expect(await handle.call('findUsers', { logins: ['viewer', 'nobody', 'bad name'] })).toEqual({
      ok: true,
      users: [viewer],
    });
    expect(fake.last().calls.filter((call) => call.method === 'getUsersByLogins')).toEqual([
      { method: 'getUsersByLogins', input: ['viewer', 'nobody'] },
    ]);
    expect(await handle.call('findUser', { login: 'viewer' })).toEqual({ ok: true, user: viewer });
    expect(await handle.call('findUser', { login: 'nobody' })).toEqual({ ok: true, user: null });
    expect(fake.last().calls.filter((call) => call.method === 'getUserByLogin')).toEqual([]);
    await harness.stop();
  });
});
