// @vitest-environment happy-dom
/**
 * The Chat widget against a fake server: live messages, deletions, the bot's messages and the
 * send box with its connection picker.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderPluginUi, type FakeServer } from '@petalbot/testing/ui';
import panel from '../src/panel.tsx';
import type { ConnectionInfo } from '../src/contract.ts';
import { RECENT_LIMIT } from '../src/limits.ts';
import { message, twitchConnection } from './fixtures.ts';

const ChatWidget = panel.widgets.find((widget) => widget.id === 'chat')?.component ?? (() => null);

const connection = (overrides: Partial<ConnectionInfo> = {}): ConnectionInfo => ({
  ...twitchConnection,
  capabilities: ['send', 'reply'],
  ...overrides,
});

/** Renders the widget and answers its two queries. */
async function show(recent: unknown[], connections: ConnectionInfo[]): Promise<FakeServer> {
  const { server } = renderPluginUi(<ChatWidget config={{}} instanceId="w1" />);
  await waitFor(() => {
    expect(server.calls('chat.recent')).toHaveLength(1);
    expect(server.calls('chat.connections')).toHaveLength(1);
  });
  act(() => {
    server.answer('chat.recent', recent);
    server.answer('chat.connections', connections);
  });
  return server;
}

const texts = () =>
  within(screen.getByRole('list', { name: 'Chat messages' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

describe('Chat widget', () => {
  it('shows recent messages newest first and follows the chat live', async () => {
    const server = await show([{ ...message('m1'), deleted: false }], [connection()]);
    expect(await screen.findByText('message m1')).toBeTruthy();
    act(() => {
      server.emit('chat.message', message('m2', { text: 'second' }));
    });
    expect(await screen.findByText('second')).toBeTruthy();
    expect(texts()).toEqual(['Viewer: second', 'Viewer: message m1']);
    act(() => {
      server.emit('chat.messageDeleted', {
        source: { platform: 'twitch', connection: 'twitch:robin' },
        messageId: 'm1',
      });
    });
    expect(await screen.findByText('(deleted)')).toBeTruthy();
    // Live through `update`: no refetch per message.
    expect(server.calls('chat.recent')).toHaveLength(1);
  });

  it('keeps a live copy without duplicates and at the server limit', async () => {
    const server = await show(
      Array.from({ length: RECENT_LIMIT }, (_, n) => ({
        ...message(`m${String(n)}`),
        deleted: false,
      })),
      [connection()],
    );
    expect(await screen.findByText('message m0')).toBeTruthy();
    act(() => {
      server.emit('chat.message', message('new'));
      server.emit('chat.message', message('new'));
    });
    expect(await screen.findByText('message new')).toBeTruthy();
    expect(texts()).toHaveLength(RECENT_LIMIT);
    expect(screen.queryByText('message m0')).toBeNull();
  });

  it("sets the bot's messages apart", async () => {
    await show([{ ...message('m1', { fromBot: true }), deleted: false }], [connection()]);
    const item = (await screen.findByText('message m1')).closest('li');
    expect(item?.dataset.fromBot).toBe('true');
    expect(within(item as HTMLElement).getByText('bot')).toBeTruthy();
  });

  it('sends to the only connection, shows the message at once and clears the box', async () => {
    const server = await show([], [connection()]);
    expect(await screen.findByText('No messages yet')).toBeTruthy();
    const box = screen.getByLabelText<HTMLInputElement>('Message');
    expect(box.placeholder).toBe('Send to twitch:robin');
    expect(screen.queryByLabelText('Send to')).toBeNull();
    await userEvent.type(box, 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(server.calls('chat.send').at(-1)).toMatchObject({
      input: { target: { connection: 'twitch:robin' }, text: 'hello' },
    });
    // Before any answer: the box is empty, the message is listed with the bot badge.
    expect(box.value).toBe('');
    const item = (await screen.findByText('hello')).closest('li');
    expect(within(item as HTMLElement).getByText('bot')).toBeTruthy();
    expect(item?.dataset.state).toBe('sending');
    expect(screen.getByRole('button', { name: 'Send' }).getAttribute('aria-busy')).toBeNull();
  });

  it('dims a slow send', async () => {
    await show([], [connection()]);
    await userEvent.type(await screen.findByLabelText('Message'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.queryByText(/sending/)).toBeNull();
    const item = (await screen.findByText('(sending...)', {}, { timeout: 2000 })).closest('li');
    expect(item?.dataset.state).toBe('slow');
  });

  it('replaces the pending message with the echo, never twice', async () => {
    const server = await show([], [connection()]);
    await userEvent.type(await screen.findByLabelText('Message'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('hello');
    act(() => {
      server.emit(
        'chat.message',
        message('m9', { text: 'hello', fromBot: true, timestamp: Date.now() }),
      );
    });
    await waitFor(() => {
      expect(texts()).toEqual(['bot Viewer: hello']);
    });
    act(() => {
      server.answer('chat.send', { ok: true, messageId: 'm9' });
    });
    await waitFor(() => {
      expect(screen.getAllByText('hello')).toHaveLength(1);
    });
  });

  it('lists a send as the newest message even when the platform clock runs ahead', async () => {
    await show(
      [{ ...message('m1', { text: 'earlier', timestamp: Date.now() + 60_000 }), deleted: false }],
      [connection()],
    );
    await screen.findByText('earlier');
    await userEvent.type(await screen.findByLabelText('Message'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('hello');
    // Newest first.
    expect(texts()).toEqual(['bot hello', 'Viewer: earlier']);
  });

  it('shows two sends of the same text until each has its echo', async () => {
    const server = await show([], [connection()]);
    const box = await screen.findByLabelText('Message');
    for (let n = 0; n < 2; n += 1) {
      await userEvent.type(box, 'gg');
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    }
    await waitFor(() => {
      expect(screen.getAllByText('gg')).toHaveLength(2);
    });
    act(() => {
      server.emit(
        'chat.message',
        message('m9', { text: 'gg', fromBot: true, timestamp: Date.now() }),
      );
    });
    // The second send stays, newest; the echo stands for the first.
    await waitFor(() => {
      const items = within(screen.getByRole('list', { name: 'Chat messages' })).getAllByRole(
        'listitem',
      );
      expect(items.map((item) => item.dataset.state ?? 'echo')).toEqual([
        expect.stringMatching(/^(sending|slow)$/) as string,
        'echo',
      ]);
    });
  });

  it('shows the pending message in every chat widget', async () => {
    const { server } = renderPluginUi(
      <>
        <ChatWidget config={{}} instanceId="w1" />
        <ChatWidget config={{}} instanceId="w2" />
      </>,
    );
    await waitFor(() => {
      expect(server.calls('chat.recent').length).toBeGreaterThan(0);
      expect(server.calls('chat.connections').length).toBeGreaterThan(0);
    });
    act(() => {
      server.answer('chat.recent', []);
      server.answer('chat.connections', [connection()]);
    });
    const [box] = await screen.findAllByLabelText('Message');
    const [send] = screen.getAllByRole('button', { name: 'Send' });
    if (!box || !send) throw new Error('no send box');
    await userEvent.type(box, 'hello');
    await userEvent.click(send);
    await waitFor(() => {
      expect(screen.getAllByText('hello')).toHaveLength(2);
    });
  });

  it('clears the box at once and keeps a blocked message, marked, with the reason', async () => {
    const server = await show([], [connection()]);
    const box = await screen.findByLabelText<HTMLInputElement>('Message');
    await userEvent.type(box, 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    act(() => {
      server.answer('chat.send', {
        ok: false,
        reason: 'forbidden',
        error: { code: 'send-vetoed', connection: 'twitch:robin', vetoedBy: 'filter' },
        message: 'Vetoed by filter: no links',
      });
    });
    expect(await screen.findByText('Message blocked by a chat rule.')).toBeTruthy();
    expect(screen.queryByText('Vetoed by filter: no links')).toBeNull();
    expect(box.value).toBe('');
    const item = (await screen.findByText('(not sent)')).closest('li');
    expect(item?.dataset.state).toBe('failed');
    expect(within(item as HTMLElement).getByText('hello')).toBeTruthy();
  });

  it.each([
    [{ cause: 'duplicate' }, 'Not sent: same as your previous message.'],
    [{}, 'The chat platform did not accept the message.'],
  ])('explains a rejected message (%o)', async (details, text) => {
    const server = await show([], [connection()]);
    const box = await screen.findByLabelText<HTMLInputElement>('Message');
    await userEvent.type(box, 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    act(() => {
      server.answer('chat.send', {
        ok: false,
        reason: 'platform-error',
        error: { code: 'message-rejected', ...details },
        message: 'msg_duplicate: identical',
      });
    });
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('explains a connection disappearing while keeping the failed message', async () => {
    const server = await show([], [connection()]);
    const box = await screen.findByLabelText<HTMLInputElement>('Message');
    await userEvent.type(box, 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    act(() => {
      server.answer('chat.send', {
        ok: false,
        reason: 'not-found',
        error: { code: 'connection-not-found', connection: 'twitch:robin' },
        message: 'DIAGNOSTIC_ONLY',
      });
    });
    expect(
      await screen.findByText(
        'This chat connection is no longer available. Choose another connection.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('DIAGNOSTIC_ONLY')).toBeNull();
    // The draft lives on as the failed message.
    expect(box.value).toBe('');
    expect(screen.getByText('hello')).toBeTruthy();
  });

  it('offers a picker with several connections, starting at the default', async () => {
    const server = await show(
      [],
      [
        connection({ id: 'kick:robin', platform: 'kick', isDefault: false }),
        connection(),
        connection({ id: 'youtube:robin', platform: 'youtube', capabilities: [] }),
      ],
    );
    const picker = await screen.findByLabelText<HTMLSelectElement>('Send to');
    expect(picker.value).toBe('twitch:robin');
    // youtube:robin can't send, so it isn't offered.
    expect([...picker.options].map((option) => option.value)).toEqual([
      'kick:robin',
      'twitch:robin',
    ]);
    await userEvent.selectOptions(picker, 'kick:robin');
    await userEvent.type(screen.getByLabelText('Message'), 'hi');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(server.calls('chat.send').at(-1)).toMatchObject({
      input: { target: { connection: 'kick:robin' } },
    });
  });

  it('falls back to the default connection when the picked one goes away', async () => {
    const kick = connection({ id: 'kick:robin', platform: 'kick', isDefault: false });
    const server = await show([], [kick, connection()]);
    await userEvent.selectOptions(await screen.findByLabelText('Send to'), 'kick:robin');
    act(() => {
      server.emit('chat.connectionsChanged', {});
    });
    await waitFor(() => {
      expect(server.calls('chat.connections')).toHaveLength(2);
    });
    act(() => {
      server.answer('chat.connections', [connection()]);
    });
    await waitFor(() => {
      expect(screen.queryByLabelText('Send to')).toBeNull();
    });
    expect(screen.getByLabelText<HTMLInputElement>('Message').placeholder).toBe(
      'Send to twitch:robin',
    );
  });

  it('keeps Send disabled for blank text', async () => {
    await show([], [connection()]);
    await userEvent.type(await screen.findByLabelText('Message'), '   ');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
  });

  it('says so when no connection can send', async () => {
    await show([], [connection({ capabilities: ['delete'] })]);
    expect(await screen.findByText('No chat connection can send messages')).toBeTruthy();
    expect(screen.queryByLabelText('Message')).toBeNull();
  });

  it('refetches the connections when they change', async () => {
    const server = await show([], []);
    expect(await screen.findByText('No chat connected')).toBeTruthy();
    expect(screen.getByText('No chat connection can send messages')).toBeTruthy();
    act(() => {
      server.emit('chat.connectionsChanged', {});
    });
    await waitFor(() => {
      expect(server.calls('chat.connections')).toHaveLength(2);
    });
    act(() => {
      server.answer('chat.connections', [connection()]);
    });
    expect(await screen.findByLabelText('Message')).toBeTruthy();
  });
});
