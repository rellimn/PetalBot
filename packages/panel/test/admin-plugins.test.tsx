import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, modUser, pluginInfo, renderApp } from './harness.tsx';

const plugins = [
  pluginInfo('chat'),
  pluginInfo('twitch', { degraded: true }),
  pluginInfo('quotes', {
    state: 'failed',
    error: 'Setup of plugin "quotes" timed out after 10000 ms',
    panel: undefined,
  }),
  pluginInfo('timers', { state: 'disabled', enabled: false, panel: undefined }),
];

const row = (name: string) =>
  screen.getByRole('row', { name: new RegExp(`^${name} ${name.toLowerCase()}`) });

describe('Admin > Plugins', () => {
  it('lists plugins with state, errors and discovery problems', async () => {
    await renderApp({
      path: '/admin/plugins',
      plugins,
      problems: [{ dir: '/srv/plugins/old-thing', message: 'Invalid package.json' }],
    });
    expect(await screen.findByRole('heading', { name: 'Plugins' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByRole('row')).toHaveLength(6); // header + 4 plugins + 1 error row
    });
    // Marks only what is off: a running plugin shows no state (phones show it under the name).
    expect(within(row('Chat')).queryByText(/running/i)).toBeNull();
    expect(within(row('Twitch')).getAllByText('Degraded')).not.toHaveLength(0);
    expect(within(row('Timers')).getAllByText('Disabled')).not.toHaveLength(0);
    expect(screen.getByText(/timed out after 10000 ms/)).toBeTruthy();
    expect(screen.getByText('1 folder could not be read')).toBeTruthy();
    expect(screen.getByText('/srv/plugins/old-thing')).toBeTruthy();
  });

  it('enables with the switch and confirms affected dependencies', async () => {
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: {
        'POST /api/plugins/timers/enable': ({ body }) =>
          (body as { withDependencies?: boolean }).withDependencies === true
            ? pluginInfo('timers')
            : apiError(409, 'confirmation_required', 'needs chat', { plugins: ['chat'] }),
      },
    });
    await userEvent.click(await screen.findByRole('switch', { name: 'Timers enabled' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Enable all 2' }));
    await waitFor(() => {
      expect(harness.requests.at(-1)).toMatchObject({
        method: 'POST',
        path: '/api/plugins/timers/enable',
        body: { withDependencies: true },
      });
    });
  });

  it('flips the switch at once and keeps it while the request runs', async () => {
    let answer: (value: unknown) => void = () => undefined;
    await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: {
        'POST /api/plugins/timers/enable': () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      },
    });
    const toggle = await screen.findByRole('switch', { name: 'Timers enabled' });
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle).toHaveProperty('disabled', false);
    answer(pluginInfo('timers'));
  });

  it("keeps the requested state until the server's state catches up", async () => {
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: { 'POST /api/plugins/timers/enable': () => pluginInfo('timers') },
    });
    const toggle = await screen.findByRole('switch', { name: 'Timers enabled' });
    await userEvent.click(toggle);
    expect(await screen.findByText('Enabled Timers')).toBeTruthy();
    // The HTTP answer is in, the socket hasn't said anything yet.
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    // Another plugin's news doesn't count as timers catching up.
    harness.setPlugin(pluginInfo('chat', { degraded: true }));
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    harness.setPlugin(pluginInfo('timers', { state: 'starting' }));
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('shows the last request when toggled twice before the server moves', async () => {
    const answers: ((value: unknown) => void)[] = [];
    const later = () =>
      new Promise((resolve) => {
        answers.push(resolve);
      });
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: {
        'POST /api/plugins/timers/enable': later,
        'POST /api/plugins/timers/disable': later,
      },
    });
    const toggle = await screen.findByRole('switch', { name: 'Timers enabled' });
    await userEvent.click(toggle);
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    // The server works through both: starts, then stops.
    harness.setPlugin(pluginInfo('timers', { state: 'starting' }));
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    harness.setPlugin(pluginInfo('timers'));
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    answers[0]?.(pluginInfo('timers'));
    await screen.findByText('Enabled Timers');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    harness.setPlugin(pluginInfo('timers', { state: 'disabled', enabled: false }));
    answers[1]?.(pluginInfo('timers', { state: 'disabled', enabled: false }));
    await screen.findByText('Disabled Timers');
    // The server's state counts again.
    harness.setPlugin(pluginInfo('timers', { state: 'starting' }));
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('keeps the requested state when the page is left and opened again', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: {
        'POST /api/plugins/timers/enable': () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      },
    });
    await userEvent.click(await screen.findByRole('switch', { name: 'Timers enabled' }));
    act(() => {
      harness.history.push('/');
    });
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Plugins' })).toBeNull();
    });
    act(() => {
      harness.history.push('/admin/plugins');
    });
    const toggle = await screen.findByRole('switch', { name: 'Timers enabled' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    answer(pluginInfo('timers'));
  });

  it('follows a later change from elsewhere', async () => {
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: { 'POST /api/plugins/timers/enable': () => pluginInfo('timers') },
    });
    const toggle = await screen.findByRole('switch', { name: 'Timers enabled' });
    await userEvent.click(toggle);
    await screen.findByText('Enabled Timers');
    harness.setPlugin(pluginInfo('timers'));
    harness.setPlugin(pluginInfo('timers', { state: 'disabled', enabled: false }));
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    });
  });

  it('snaps back with a toast when enabling fails', async () => {
    await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: { 'POST /api/plugins/timers/enable': () => apiError(500, 'internal', 'boom') },
    });
    const toggle = await screen.findByRole('switch', { name: 'Timers enabled' });
    await userEvent.click(toggle);
    expect(await screen.findByText('Could not enable Timers')).toBeTruthy();
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('shows the requested state during the confirmation and snaps back on Cancel', async () => {
    await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: {
        'POST /api/plugins/timers/enable': () =>
          apiError(409, 'confirmation_required', 'needs chat', { plugins: ['chat'] }),
      },
    });
    const toggle = await screen.findByRole('switch', { name: 'Timers enabled' });
    await userEvent.click(toggle);
    await screen.findByRole('button', { name: 'Enable all 2' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    });
  });

  it('the switch disables while starting', async () => {
    await renderApp({
      path: '/admin/plugins',
      plugins: [pluginInfo('timers', { state: 'starting' })],
    });
    expect(await screen.findByRole('switch', { name: 'Timers enabled' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('reloads and opens settings from the row menu', async () => {
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: {
        'POST /api/plugins/chat/reload': () => pluginInfo('chat'),
        'GET /api/plugins/chat/settings': () => ({ values: {}, schema: null }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Chat actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reload' }));
    expect(await screen.findByText('Reloaded Chat')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Chat actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Settings' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/settings/chat');
    });
  });

  it('deletes data of a disabled plugin after typing its id', async () => {
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: {
        'DELETE /api/plugins/timers/data': () => ({
          droppedTables: ['timers_jobs'],
          overlayInstances: 1,
        }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Chat actions' }));
    expect(
      screen.getByRole('menuitem', { name: 'Delete data...' }).getAttribute('aria-disabled'),
    ).toBe('true');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Timers actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete data...' }));
    // The dialog names the plugin by its name; only the confirm box asks for the id.
    expect(screen.getByRole('dialog', { name: 'Delete all data of Timers?' })).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Type timers to confirm'), 'timers');
    await userEvent.click(screen.getByRole('button', { name: 'Delete data' }));
    expect(await screen.findByText('Deleted the data of Timers')).toBeTruthy();
    expect(harness.requests.at(-1)).toMatchObject({
      method: 'DELETE',
      body: { confirm: 'timers' },
    });
  });

  it('rescans and reloads the list', async () => {
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins,
      routes: { 'POST /api/plugins/rescan': () => undefined },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Rescan' }));
    await waitFor(() => {
      expect(
        harness.requests.slice(-2).map((request) => `${request.method} ${request.path}`),
      ).toEqual(['POST /api/plugins/rescan', 'GET /api/plugins']);
    });
  });

  it('sorting by State orders failed, disabled, running', async () => {
    await renderApp({ path: '/admin/plugins', plugins });
    await userEvent.click(await screen.findByRole('button', { name: 'State' }));
    const names = () =>
      screen
        .getAllByRole('switch')
        .map((toggle) => toggle.getAttribute('aria-label')?.replace(' enabled', ''));
    expect(names()).toEqual(['Quotes', 'Twitch', 'Timers', 'Chat']);
    await userEvent.click(screen.getByRole('button', { name: 'State' }));
    expect(names()).toEqual(['Chat', 'Timers', 'Twitch', 'Quotes']);
  });

  it('Delete data is disabled while enabled', async () => {
    await renderApp({ path: '/admin/plugins', plugins });
    await userEvent.click(await screen.findByRole('button', { name: 'Chat actions' }));
    expect(
      screen.getByRole('menuitem', { name: 'Delete data...' }).getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('the Accounts item navigates to /admin/accounts for a platform plugin', async () => {
    const harness = await renderApp({
      path: '/admin/plugins',
      plugins: [pluginInfo('twitch', { accounts: true, hasSettings: true })],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Twitch actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Settings' })).toBeNull();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Accounts' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/admin/accounts');
    });
  });

  it('is for owners only', async () => {
    await renderApp({ path: '/admin/plugins', user: modUser, plugins });
    expect(await screen.findByText('This page is for owners.')).toBeTruthy();
  });
});
