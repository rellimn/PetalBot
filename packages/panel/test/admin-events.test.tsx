import { act, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FakeSocket, ownerUser, pluginInfo, renderApp } from './harness.tsx';

const event = (id: string, name: string) => ({
  id,
  name,
  payload: { text: id },
  source: name.split('.')[0],
  timestamp: 1,
  depth: 0,
});

describe('Admin > Events', () => {
  it('Source names the plugin like Logs, with the depth', async () => {
    await renderApp({
      path: '/admin/events',
      plugins: [pluginInfo('chat', { name: 'Chat hub' })],
      routes: {
        'GET /api/events': () => ({
          events: [{ ...event('e1', 'chat.message'), depth: 2 }, event('e0', 'quotes.added')],
        }),
      },
    });
    expect(await screen.findByText('Chat hub, depth 2')).toBeTruthy();
    // A source without a plugin keeps its id.
    expect(screen.getByText('quotes')).toBeTruthy();
  });

  it('the name filter narrows and No matches appears', async () => {
    const harness = await renderApp({
      path: '/admin/events',
      routes: {
        'GET /api/events': () => ({
          events: [event('e2', 'chat.message'), event('e1', 'quotes.added')],
        }),
      },
    });
    expect(await screen.findByText('chat.message')).toBeTruthy();
    await waitFor(() => {
      expect(harness.socket.ofType('inspect')).toMatchObject([{ enabled: true }]);
    });
    await userEvent.type(screen.getByLabelText('Filter by name'), 'quotes');
    expect(screen.queryByText('chat.message')).toBeNull();
    expect(screen.getByText('quotes.added')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Filter by name'), 'zzz');
    expect(await screen.findByText('No matches')).toBeTruthy();
    expect(screen.queryByText('No events')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(await screen.findByText('chat.message')).toBeTruthy();
  });

  it('a live event newer than the history shows once', async () => {
    const harness = await renderApp({
      path: '/admin/events',
      routes: { 'GET /api/events': () => ({ events: [event('e1', 'quotes.added')] }) },
    });
    await screen.findByText('quotes.added');
    await waitFor(() => {
      expect(harness.socket.ofType('inspect')).toMatchObject([{ enabled: true }]);
    });
    act(() => {
      harness.socket.receive({ type: 'inspect.event', envelope: event('e1', 'quotes.added') });
      harness.socket.receive({ type: 'inspect.event', envelope: event('e2', 'stream.follow') });
    });
    expect(await screen.findByText('stream.follow')).toBeTruthy();
    expect(screen.getAllByText('quotes.added')).toHaveLength(1);
  });

  it('after a reconnect the live list is cleared and the history refetched', async () => {
    let boot = 1;
    const harness = await renderApp({
      path: '/admin/events',
      routes: {
        'GET /api/events': () => ({
          events: boot === 1 ? [event('e9', 'old.boot')] : [event('e1', 'new.boot')],
        }),
      },
    });
    await screen.findByText('old.boot');
    await waitFor(() => {
      expect(harness.socket.ofType('inspect')).toMatchObject([{ enabled: true }]);
    });
    act(() => {
      harness.socket.receive({ type: 'inspect.event', envelope: event('ea', 'live.before') });
    });
    expect(await screen.findByText('live.before')).toBeTruthy();
    boot = 2;
    act(() => {
      harness.socket.drop();
    });
    await waitFor(
      () => {
        expect(FakeSocket.all.length).toBe(2);
      },
      { timeout: 2000 },
    );
    act(() => {
      FakeSocket.latest().receive({ type: 'hello', identity: { kind: 'panel', user: ownerUser } });
    });
    expect(await screen.findByText('new.boot')).toBeTruthy();
    expect(screen.queryByText('live.before')).toBeNull();
    expect(screen.queryByText('old.boot')).toBeNull();
  });
});
