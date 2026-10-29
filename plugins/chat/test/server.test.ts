/**
 * Server tests for the chat domain, against fake providers.
 *
 * The harness adds the fake providers and pushes through their handles, so the harness is "the
 * platform" here.
 */
import { describe, expect, it, vi } from 'vitest';
import { ValidationError, fail, type PanelUser, type ProviderImpl } from '@petalbot/sdk';
import { createTestHarness } from '@petalbot/testing';
import chat from '../src/server.ts';
import { RECENT_LIMIT } from '../src/limits.ts';
import { permissionDenied, type chatContract } from '../src/contract.ts';
import {
  inbound,
  message,
  recordingLogger,
  startPlatform,
  startTap,
  twitch,
  twitchConnection,
  viewer,
} from './fixtures.ts';

type Fake = ProviderImpl<typeof chatContract.providers.platform>;

const sends = () =>
  vi.fn((input: { text: string }) =>
    Promise.resolve({ ok: true as const, messageId: `sent:${input.text}` }),
  );

const other = { channel: 'other', displayName: 'other', isDefault: false };

/** chat with one Twitch connection, twitch:robin, whose provider is `fake`. */
async function connected(
  fake: Fake,
  options: { logger?: ReturnType<typeof recordingLogger> } = {},
) {
  const harness = await createTestHarness(chat, options.logger ? { logger: options.logger } : {});
  const provided = harness.addProvider('chat.platform', 'twitch:robin', {
    info: twitch,
    methods: fake,
  });
  return Object.assign(harness, { provided });
}

const names = (events: readonly { name: string }[], name: string) =>
  events.filter((event) => event.name === name);

describe('chat connections', () => {
  it('lists live providers with the methods they implement', async () => {
    const harness = await connected({ send: sends(), delete: () => Promise.resolve({ ok: true }) });
    await expect(harness.call('chat.connections')).resolves.toEqual([
      { ...twitchConnection, capabilities: ['send', 'delete'] },
    ]);
    await harness.idle();
    expect(names(harness.events, 'chat.connectionsChanged')).toHaveLength(1);
    await harness.stop();
  });

  it('drops a connection when its provider goes away', async () => {
    const harness = await connected({ send: sends() });
    const second = harness.addProvider('chat.platform', 'twitch:other', {
      info: other,
      methods: { send: sends() },
    });
    second.dispose();
    await expect(harness.call('chat.connections')).resolves.toMatchObject([{ id: 'twitch:robin' }]);
    await expect(
      harness.call('chat.send', { target: { connection: 'twitch:other' }, text: 'hi' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'not-found',
      error: { code: 'connection-not-found', connection: 'twitch:other' },
      message: 'There is no chat connection "twitch:other"',
    });
    await harness.idle();
    expect(names(harness.events, 'chat.connectionsChanged')).toHaveLength(3);
    await harness.stop();
  });

  it('drops the connections of a platform plugin that stops', async () => {
    const harness = await createTestHarness(chat);
    await startPlatform(harness, 'kick', 'kick:robin');
    await expect(harness.call('chat.connections')).resolves.toMatchObject([{ id: 'kick:robin' }]);
    await harness.kernel.stop('kick');
    await expect(harness.call('chat.connections')).resolves.toEqual([]);
    await harness.stop();
  });

  it('keeps connections across a chat restart without registering again', async () => {
    const harness = await connected({ send: sends() });
    await harness.kernel.stop('chat');
    await harness.kernel.start(chat);
    await expect(harness.call('chat.connections')).resolves.toMatchObject([{ id: 'twitch:robin' }]);
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: 'hi' }),
    ).resolves.toEqual({ ok: true, messageId: 'sent:hi' });
    await harness.stop();
  });

  it('resolves a platform to its default connection, or to its only one', async () => {
    const harness = await connected({ send: sends() });
    harness.addProvider('chat.platform', 'twitch:other', {
      info: other,
      methods: { send: sends() },
    });
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: 'hi' }),
    ).resolves.toEqual({ ok: true, messageId: 'sent:hi' });
    harness.provided.update({ ...twitch, isDefault: false });
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: 'hi' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'custom',
      error: {
        code: 'ambiguous-target',
        platform: 'twitch',
        connections: ['twitch:robin', 'twitch:other'],
      },
      message: 'Several twitch chats are connected and none is the default',
    });
    await expect(
      harness.call('chat.send', { target: { platform: 'youtube' }, text: 'hi' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'not-found',
      error: { code: 'platform-not-connected', platform: 'youtube' },
      message: 'No youtube chat is connected',
    });
    await harness.stop();
  });

  it('follows an isDefault change made with update', async () => {
    const harness = await connected({ send: sends() });
    const second = harness.addProvider('chat.platform', 'twitch:other', {
      info: other,
      methods: { send: () => Promise.resolve({ ok: true, messageId: 'other-1' }) },
    });
    harness.provided.update({ ...twitch, isDefault: false });
    second.update({ ...other, isDefault: true });
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: 'hi' }),
    ).resolves.toEqual({ ok: true, messageId: 'other-1' });
    await expect(harness.call('chat.connections')).resolves.toMatchObject([
      { id: 'twitch:robin', isDefault: false },
      { id: 'twitch:other', isDefault: true },
    ]);
    await harness.idle();
    // added x2, updated x2
    expect(names(harness.events, 'chat.connectionsChanged')).toHaveLength(4);
    await harness.stop();
  });
});

describe('chat outbound', () => {
  it('sends the text as chat.beforeSend left it', async () => {
    const send = sends();
    const harness = await connected({ send });
    const seen: unknown[] = [];
    await startTap(harness, 'shouter', (input) => {
      seen.push(input);
      return { ...input, text: input.text.toUpperCase() };
    });
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: '  hello ' }),
    ).resolves.toEqual({ ok: true, messageId: 'sent:HELLO' });
    expect(seen).toEqual([
      {
        connection: 'twitch:robin',
        text: 'hello',
        actor: { kind: 'plugin', pluginId: 'petalbot-test-caller' },
      },
    ]);
    expect(send).toHaveBeenCalledWith({ text: 'HELLO' });
    await harness.stop();
  });

  it('shows chat.beforeSend taps the panel user who sent', async () => {
    const harness = await connected({ send: sends() });
    const mia: PanelUser = { id: 'mia-id', name: 'mia', role: 'mod' };
    const seen: unknown[] = [];
    await startTap(harness, 'watcher', (input) => {
      seen.push(input.actor);
    });
    await harness.kernel.callFromClient(
      'chat.send',
      { target: { platform: 'twitch' }, text: 'hi' },
      { kind: 'panel', user: mia },
    );
    expect(seen).toEqual([{ kind: 'user', user: mia }]);
    await harness.stop();
  });

  it('answers provider-error when a provider never settles', async () => {
    vi.useFakeTimers();
    try {
      const harness = await connected({ send: () => new Promise(() => undefined) });
      const result = harness.call('chat.send', { target: { platform: 'twitch' }, text: 'hi' });
      await vi.advanceTimersByTimeAsync(12_000);
      await expect(result).resolves.toMatchObject({
        ok: false,
        reason: 'platform-error',
        error: { code: 'provider-error', connection: 'twitch:robin', capability: 'send' },
      });
      await harness.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves a message-free domain failure returned by the provider', async () => {
    const harness = await connected({ send: () => Promise.resolve(fail(permissionDenied, {})) });
    await expect(
      harness.call('chat.send', { target: { connection: 'twitch:robin' }, text: 'hi' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'forbidden',
      error: { code: 'permission-denied' },
    });
    await harness.stop();
  });

  it('answers forbidden for a vetoed message and never calls the provider', async () => {
    const send = sends();
    const harness = await connected({ send });
    await startTap(harness, 'filter', (input, { veto }) =>
      input.text.includes('spoiler') ? veto('no spoilers') : undefined,
    );
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: 'big spoiler' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'forbidden',
      error: { code: 'send-vetoed', connection: 'twitch:robin', vetoedBy: 'filter' },
      message: 'Vetoed by filter: no spoilers',
    });
    expect(send).not.toHaveBeenCalled();
    await harness.stop();
  });

  it('answers unsupported without running the hook when the provider lacks the method', async () => {
    const harness = await connected({});
    const tap = vi.fn(() => undefined);
    await startTap(harness, 'watcher', tap);
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: 'hi' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'unsupported',
      error: { code: 'unsupported-capability', connection: 'twitch:robin', capability: 'send' },
      message: 'robin (twitch:robin) cannot send messages',
    });
    expect(tap).not.toHaveBeenCalled();
    await harness.stop();
  });

  it('turns a throwing provider into a logged platform-error', async () => {
    const logger = recordingLogger();
    const harness = await connected(
      { send: () => Promise.reject(new Error('socket closed')) },
      { logger },
    );
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: 'hi' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'platform-error',
      error: { code: 'provider-error', connection: 'twitch:robin', capability: 'send' },
      message: 'twitch:robin: socket closed',
    });
    expect(logger.lines).toContainEqual({
      level: 'error',
      message: 'Chat provider failed',
      data: { connection: 'twitch:robin', method: 'send', error: 'socket closed' },
    });
    await harness.stop();
  });

  it("passes the provider's own failures through", async () => {
    const harness = await connected({
      send: () =>
        Promise.resolve({
          ok: false,
          reason: 'rate-limited',
          error: { code: 'rate-limited' },
          message: 'Twitch dropped it',
        }),
    });
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: 'hi' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'rate-limited',
      error: { code: 'rate-limited' },
      message: 'Twitch dropped it',
    });
    await harness.stop();
  });

  it('rejects text that is empty after trimming', async () => {
    const harness = await connected({ send: sends() });
    await expect(
      harness.call('chat.send', { target: { platform: 'twitch' }, text: '   ' }),
    ).rejects.toBeInstanceOf(ValidationError);
    await harness.stop();
  });

  it('replies through the provider, with the replied-to id in the hook', async () => {
    const reply = vi.fn(() =>
      Promise.resolve({ ok: true as const, messageId: 'r1', delivery: 'native' as const }),
    );
    const harness = await connected({ reply });
    const seen: unknown[] = [];
    await startTap(harness, 'watcher', (input) => {
      seen.push(input.replyTo);
    });
    const to = message('m1');
    await expect(harness.call('chat.reply', { to, text: 'thanks' })).resolves.toEqual({
      ok: true,
      messageId: 'r1',
      delivery: 'native',
    });
    expect(reply).toHaveBeenCalledWith({ to: { id: 'm1', user: viewer }, text: 'thanks' });
    expect(seen).toEqual(['m1']);
    await harness.stop();
  });

  it('answers unsupported for a reply on a provider without reply', async () => {
    const harness = await connected({ send: sends() });
    await expect(
      harness.call('chat.reply', { to: message('m1'), text: 'thanks' }),
    ).resolves.toMatchObject({ ok: false, reason: 'unsupported' });
    await harness.stop();
  });

  it('broadcasts to every connection in parallel, one result each', async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const harness = await connected({
      send: async () => {
        await slow;
        return { ok: true, messageId: 't1' };
      },
    });
    await startPlatform(harness, 'kick', 'kick:robin');
    harness.addProvider('chat.platform', 'youtube:robin', {
      info: { ...twitch, isDefault: false },
    });
    const all = harness.call('chat.broadcast', { text: 'Starting!' });
    release();
    await expect(all).resolves.toEqual({
      'twitch:robin': { ok: true, messageId: 't1' },
      'kick:robin': { ok: true, messageId: 'kick-1' },
      'youtube:robin': {
        ok: false,
        reason: 'unsupported',
        error: { code: 'unsupported-capability', connection: 'youtube:robin', capability: 'send' },
        message: 'robin (youtube:robin) cannot send messages',
      },
    });
    await expect(
      harness.call('chat.broadcast', { text: 'x', platforms: ['kick', 'twitch'] }),
    ).resolves.toMatchObject({ 'kick:robin': { ok: true }, 'twitch:robin': { ok: true } });
    await expect(
      harness.call('chat.broadcast', { text: 'x', connections: ['kick:robin'] }),
    ).resolves.toEqual({ 'kick:robin': { ok: true, messageId: 'kick-1' } });
    await harness.stop();
  });

  it('applies a veto only to the connection it was made for', async () => {
    const harness = await connected({ send: sends() });
    await startPlatform(harness, 'kick', 'kick:robin');
    await startTap(harness, 'filter', (input, { veto }) =>
      input.connection === 'kick:robin' ? veto('not on kick') : undefined,
    );
    await expect(
      harness.call('chat.broadcast', {
        text: 'hi',
        connections: ['twitch:robin', 'kick:robin', 'twitch:gone'],
      }),
    ).resolves.toEqual({
      'twitch:gone': {
        ok: false,
        reason: 'not-found',
        error: { code: 'connection-not-found', connection: 'twitch:gone' },
        message: 'There is no chat connection "twitch:gone"',
      },
      'twitch:robin': { ok: true, messageId: 'sent:hi' },
      'kick:robin': {
        ok: false,
        reason: 'forbidden',
        error: { code: 'send-vetoed', connection: 'kick:robin', vetoedBy: 'filter' },
        message: 'Vetoed by filter: not on kick',
      },
    });
    await harness.stop();
  });

  it('answers not-found for requested connections that are not there', async () => {
    const harness = await connected({ send: sends() });
    await expect(
      harness.call('chat.broadcast', { text: 'hi', connections: ['twitch:robin', 'twitch:gone'] }),
    ).resolves.toEqual({
      'twitch:robin': { ok: true, messageId: 'sent:hi' },
      'twitch:gone': {
        ok: false,
        reason: 'not-found',
        error: { code: 'connection-not-found', connection: 'twitch:gone' },
        message: 'There is no chat connection "twitch:gone"',
      },
    });
    await harness.stop();
  });

  it('deletes and times out through the provider without the hook', async () => {
    const remove = vi.fn(() => Promise.resolve({ ok: true as const }));
    const timeout = vi.fn(() => Promise.resolve({ ok: true as const }));
    const harness = await connected({ delete: remove, timeout });
    const tap = vi.fn(() => undefined);
    await startTap(harness, 'watcher', tap);
    const target = { platform: 'twitch' };
    await expect(harness.call('chat.delete', { target, messageId: 'm1' })).resolves.toEqual({
      ok: true,
    });
    await expect(
      harness.call('chat.timeout', { viewer: spammer, seconds: 600, reason: 'spam' }),
    ).resolves.toEqual({ ok: true });
    expect(remove).toHaveBeenCalledWith({ messageId: 'm1' });
    expect(timeout).toHaveBeenCalledWith({ userId: 'u1', seconds: 600, reason: 'spam' });
    expect(tap).not.toHaveBeenCalled();
    await expect(
      harness.call('chat.timeout', {
        viewer: { ...spammer, connection: 'twitch:nope' },
        seconds: 1,
      }),
    ).resolves.toMatchObject({ ok: false, reason: 'not-found' });
    await harness.stop();
  });

  it("times out the viewer's connection", async () => {
    const timeout = vi.fn(() => Promise.resolve({ ok: true as const }));
    const harness = await connected({ timeout });
    await expect(harness.call('chat.timeout', { viewer: spammer, seconds: 60 })).resolves.toEqual({
      ok: true,
    });
    expect(timeout).toHaveBeenCalledWith({ userId: 'u1', seconds: 60 });
    await harness.stop();
  });

  it('rejects a viewer whose platform differs from its connection', async () => {
    const harness = await connected({ timeout: () => Promise.resolve({ ok: true as const }) });
    await expect(
      harness.call('chat.timeout', { viewer: { ...spammer, platform: 'youtube' }, seconds: 60 }),
    ).rejects.toThrow(/platform/);
    await harness.stop();
  });
});

const spammer = {
  id: 'u1',
  login: 'mia',
  displayName: 'Mia',
  platform: 'twitch',
  connection: 'twitch:robin',
};

describe('chat inbound', () => {
  it('emits pushed messages with the source taken from the provider key', async () => {
    const harness = await connected({});
    harness.provided.push('message', inbound('m1'));
    await harness.idle();
    expect(names(harness.events, 'chat.message')[0]).toMatchObject({
      payload: { id: 'm1', source: { platform: 'twitch', connection: 'twitch:robin' } },
    });
    await harness.stop();
  });

  it('keeps the last messages, oldest first', async () => {
    const harness = await connected({});
    for (let n = 1; n <= RECENT_LIMIT + 2; n += 1) {
      harness.provided.push('message', inbound(`m${String(n)}`));
    }
    await harness.idle();
    const recent = await harness.call('chat.recent');
    expect(recent).toHaveLength(RECENT_LIMIT);
    expect(recent[0]).toEqual({ ...message('m3'), deleted: false });
    expect(recent.at(-1)?.id).toBe(`m${String(RECENT_LIMIT + 2)}`);
    expect(names(harness.events, 'chat.message')).toHaveLength(RECENT_LIMIT + 2);
    await harness.stop();
  });

  it('marks deleted messages and announces the deletion', async () => {
    const harness = await connected({});
    harness.provided.push('message', inbound('m1'));
    harness.provided.push('message', inbound('m2'));
    harness.provided.push('messageDeleted', { messageId: 'm1' });
    await harness.idle();
    await expect(harness.call('chat.recent')).resolves.toMatchObject([
      { id: 'm1', deleted: true },
      { id: 'm2', deleted: false },
    ]);
    expect(harness.events.at(-1)).toMatchObject({
      name: 'chat.messageDeleted',
      payload: { source: { platform: 'twitch', connection: 'twitch:robin' }, messageId: 'm1' },
    });
    await harness.stop();
  });

  it('drops a message the platform delivers twice', async () => {
    const harness = await connected({});
    harness.provided.push('message', inbound('m1'));
    harness.provided.push('message', inbound('m1', { text: 'again' }));
    await harness.idle();
    await expect(harness.call('chat.recent')).resolves.toMatchObject([
      { id: 'm1', text: 'message m1' },
    ]);
    expect(names(harness.events, 'chat.message')).toHaveLength(1);
    await harness.stop();
  });

  it('tells apart equal message ids from different connections', async () => {
    const harness = await connected({});
    const second = harness.addProvider('chat.platform', 'twitch:other', { info: other });
    harness.provided.push('message', inbound('m1'));
    second.push('message', inbound('m1'));
    second.push('messageDeleted', { messageId: 'm1' });
    await harness.idle();
    await expect(harness.call('chat.recent')).resolves.toMatchObject([
      { id: 'm1', source: { connection: 'twitch:robin' }, deleted: false },
      { id: 'm1', source: { connection: 'twitch:other' }, deleted: true },
    ]);
    await harness.stop();
  });

  it('rejects a malformed push at the platform and emits nothing', async () => {
    const harness = await connected({});
    expect(() => {
      harness.provided.push('message', { ...inbound('m1'), id: '' });
    }).toThrow(ValidationError);
    await harness.idle();
    expect(names(harness.events, 'chat.message')).toEqual([]);
    await harness.stop();
  });
});

describe('finding viewers', () => {
  const robin = { id: 'u7', login: 'robin', displayName: 'Robin' };

  it('finds a viewer by name', async () => {
    const findUser = vi.fn(() => Promise.resolve({ ok: true as const, user: robin }));
    const harness = await connected({ findUser });
    await expect(
      harness.call('chat.findViewer', { connection: 'twitch:robin', name: 'robin' }),
    ).resolves.toEqual({ ok: true, ...robin, platform: 'twitch', connection: 'twitch:robin' });
    await harness.stop();
  });

  it('strips @ and ignores case', async () => {
    const findUser = vi.fn(() => Promise.resolve({ ok: true as const, user: robin }));
    const harness = await connected({ findUser });
    await harness.call('chat.findViewer', { connection: 'twitch:robin', name: ' @Robin ' });
    expect(findUser).toHaveBeenCalledWith({ login: 'robin' });
    await harness.stop();
  });

  it('answers viewer-not-found', async () => {
    const harness = await connected({
      findUser: () => Promise.resolve({ ok: true as const, user: null }),
    });
    await expect(
      harness.call('chat.findViewer', { connection: 'twitch:robin', name: 'typo' }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'not-found',
      error: { code: 'viewer-not-found', name: 'typo' },
    });
    await harness.stop();
  });

  it('answers unsupported-capability without findUser', async () => {
    const harness = await connected({});
    await expect(
      harness.call('chat.findViewer', { connection: 'twitch:robin', name: 'robin' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'unsupported-capability' } });
    await harness.stop();
  });

  it('answers viewer-not-found for a lone @', async () => {
    const findUser = vi.fn(() => Promise.resolve({ ok: true as const, user: robin }));
    const harness = await connected({ findUser });
    await expect(
      harness.call('chat.findViewer', { connection: 'twitch:robin', name: '@' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'viewer-not-found' } });
    expect(findUser).not.toHaveBeenCalled();
    await harness.stop();
  });
});

describe('viewers present', () => {
  it('lists the viewers present with platform and connection', async () => {
    const harness = await connected({
      presentViewers: () =>
        Promise.resolve({
          ok: true as const,
          viewers: [
            { id: 'u1', login: 'robin', displayName: 'Robin', subscriber: true },
            { id: 'u2', login: 'kiwi', displayName: 'Kiwi' },
          ],
        }),
    });
    await expect(
      harness.call('chat.presentViewers', { connection: 'twitch:robin' }),
    ).resolves.toEqual({
      ok: true,
      viewers: [
        {
          id: 'u1',
          login: 'robin',
          displayName: 'Robin',
          subscriber: true,
          platform: 'twitch',
          connection: 'twitch:robin',
        },
        {
          id: 'u2',
          login: 'kiwi',
          displayName: 'Kiwi',
          platform: 'twitch',
          connection: 'twitch:robin',
        },
      ],
    });
    await harness.stop();
  });

  it('presentViewers is unsupported without the capability', async () => {
    const harness = await connected({});
    await expect(
      harness.call('chat.presentViewers', { connection: 'twitch:robin' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'unsupported-capability' } });
    await harness.stop();
  });
});

describe('finding many viewers', () => {
  it('findViewers normalizes, dedupes and batches by 100', async () => {
    const findUsers = vi.fn((input: { logins: string[] }) =>
      Promise.resolve({
        ok: true as const,
        users: input.logins
          .filter((login) => login !== 'gone' && !login.includes(' '))
          .map((login) => ({ id: `id-${login}`, login, displayName: login })),
      }),
    );
    const harness = await connected({ findUsers });
    const names = [
      '@Robin',
      'robin',
      'ROBIN',
      'bad name!',
      'gone',
      ...Array.from({ length: 245 }, (_, index) => `v${String(index)}`),
    ];
    const result = await harness.call('chat.findViewers', { connection: 'twitch:robin', names });
    expect(findUsers).toHaveBeenCalledTimes(3);
    for (const [input] of findUsers.mock.calls) {
      expect(input.logins.length).toBeLessThanOrEqual(100);
      expect(new Set(input.logins).size).toBe(input.logins.length);
    }
    expect(findUsers.mock.calls.flatMap(([input]) => input.logins)).toHaveLength(248);
    if (!result.ok) throw new Error('expected ok');
    expect(result.missing).toEqual(['bad name!', 'gone']);
    expect(result.found).toHaveLength(246);
    expect(result.found[0]).toEqual({
      id: 'id-robin',
      login: 'robin',
      displayName: 'robin',
      platform: 'twitch',
      connection: 'twitch:robin',
    });
    await harness.stop();
  });

  it('findViewers stops at the first failed batch', async () => {
    let calls = 0;
    const harness = await connected({
      findUsers: () => {
        calls += 1;
        return Promise.resolve(
          calls === 2 ? fail(permissionDenied, {}, 'nope') : { ok: true as const, users: [] },
        );
      },
    });
    const names = Array.from({ length: 250 }, (_, index) => `v${String(index)}`);
    await expect(
      harness.call('chat.findViewers', { connection: 'twitch:robin', names }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'permission-denied' } });
    expect(calls).toBe(2);
    await harness.stop();
  });

  it('findViewers is unsupported without findUsers', async () => {
    const harness = await connected({});
    await expect(
      harness.call('chat.findViewers', { connection: 'twitch:robin', names: ['robin'] }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'unsupported-capability' } });
    await harness.stop();
  });
});

describe('platform label and accent', () => {
  it('connections carry platform label and accent', async () => {
    const harness = await connected({});
    harness.addProvider('chat.platform', 'twitch:other', {
      info: { ...other, platformLabel: 'Twitch!', accent: '#9146ff' },
      methods: {},
    });
    await expect(harness.call('chat.connections')).resolves.toEqual([
      expect.objectContaining({ id: 'twitch:robin', platformLabel: 'Twitch', accent: null }),
      expect.objectContaining({ id: 'twitch:other', platformLabel: 'Twitch!', accent: '#9146ff' }),
    ]);
    await harness.stop();
  });

  it('connections carry the bot account', async () => {
    const harness = await connected({});
    const bot = { id: 'b1', login: 'petalbot', displayName: 'PetalBot' };
    harness.addProvider('chat.platform', 'twitch:other', { info: { ...other, bot }, methods: {} });
    await expect(harness.call('chat.connections')).resolves.toEqual([
      expect.objectContaining({ id: 'twitch:robin', bot: null }),
      expect.objectContaining({ id: 'twitch:other', bot }),
    ]);
    await harness.stop();
  });
});
