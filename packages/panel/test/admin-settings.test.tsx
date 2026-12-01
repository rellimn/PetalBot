import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, modUser, pluginInfo, renderApp } from './harness.tsx';

const zoneRoutes = () => {
  let timeZone = 'UTC';
  return {
    'GET /api/admin/settings': () => ({ timeZone }),
    'PUT /api/admin/settings': ({ body }: { body: unknown }) => {
      timeZone = (body as { timeZone: string }).timeZone;
      return { timeZone };
    },
  };
};

const pluginRoutes = (id: string) => ({
  [`GET /api/plugins/${id}/settings`]: () => ({
    values: { greeting: 'hi' },
    schema: {
      type: 'object',
      properties: { greeting: { type: 'string', default: 'hi' } },
    },
  }),
  [`GET /api/plugins/${id}/secrets`]: () => ({ secrets: [] }),
});

const plugins = [
  pluginInfo('twitch'),
  pluginInfo('commands'),
  pluginInfo('stream'),
  pluginInfo('counter', { hasSettings: false }),
];

const settingsList = () => screen.findByRole('navigation', { name: 'Settings' });
const timeZone = () => screen.findByRole<HTMLSelectElement>('combobox', { name: 'Time zone' });

describe('System > Settings', () => {
  it('lists General and the plugins with settings', async () => {
    await renderApp({ path: '/settings', plugins, routes: zoneRoutes() });
    expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeTruthy();
    const list = await settingsList();
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['General', 'Commands', 'Stream', 'Twitch']);
    expect(within(list).getByRole('heading', { name: 'Plugins' })).toBeTruthy();
    expect(within(list).getByRole('link', { name: 'General' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(list).getByRole('link', { name: 'Commands' }).getAttribute('href')).toBe(
      '/settings/commands',
    );
  });

  it('opens General at /settings and a plugin at /settings/commands', async () => {
    const app = await renderApp({
      path: '/settings',
      plugins,
      routes: { ...zoneRoutes(), ...pluginRoutes('commands') },
    });
    expect(await screen.findByRole('region', { name: 'General' })).toBeTruthy();
    await userEvent.click(within(await settingsList()).getByRole('link', { name: 'Commands' }));
    expect(await screen.findByRole('region', { name: 'Commands' })).toBeTruthy();
    expect(app.history.location.pathname).toBe('/settings/commands');
    expect(
      within(await settingsList())
        .getByRole('link', { name: 'Commands' })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('redirects /admin/settings to /settings', async () => {
    const app = await renderApp({ path: '/admin/settings', routes: zoneRoutes() });
    expect(await screen.findByRole('region', { name: 'General' })).toBeTruthy();
    expect(app.history.location.pathname).toBe('/settings');
  });

  it('asks before switching with unsaved changes', async () => {
    const app = await renderApp({
      path: '/settings',
      plugins,
      routes: { ...zoneRoutes(), ...pluginRoutes('commands') },
    });
    const select = await timeZone();
    await waitFor(() => {
      expect(select.value).toBe('UTC');
    });
    await userEvent.selectOptions(select, 'Europe/Berlin');
    await userEvent.click(within(await settingsList()).getByRole('link', { name: 'Commands' }));
    await screen.findByRole('dialog', { name: 'Save your changes?' });
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(app.history.location.pathname).toBe('/settings');
    expect((await timeZone()).value).toBe('Europe/Berlin');
    // A sidebar link asks too.
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await userEvent.click(within(nav).getByRole('link', { name: 'Dashboard' }));
    expect(await screen.findByRole('dialog', { name: 'Save your changes?' })).toBeTruthy();
  });

  it('saves and becomes clean', async () => {
    const app = await renderApp({ path: '/settings', routes: zoneRoutes() });
    const select = await timeZone();
    await waitFor(() => {
      expect(select.value).toBe('UTC');
    });
    const general = screen.getByRole('region', { name: 'General' });
    expect(within(general).getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    await userEvent.selectOptions(select, 'Europe/Berlin');
    expect(within(general).getByText('Unsaved changes')).toBeTruthy();
    await userEvent.click(within(general).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(app.requests.find((r) => r.method === 'PUT')?.body).toEqual({
        timeZone: 'Europe/Berlin',
      });
    });
    await waitFor(() => {
      expect(within(general).getByRole('button', { name: 'Save' })).toHaveProperty(
        'disabled',
        true,
      );
    });
    expect(within(general).queryByText('Unsaved changes')).toBeNull();
    expect((await timeZone()).value).toBe('Europe/Berlin');
  });

  it('discards changes', async () => {
    await renderApp({ path: '/settings', routes: zoneRoutes() });
    const select = await timeZone();
    await waitFor(() => {
      expect(select.value).toBe('UTC');
    });
    await userEvent.selectOptions(select, 'Europe/Berlin');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect((await timeZone()).value).toBe('UTC');
  });

  it('lists the stored zone even when the browser does not know it', async () => {
    await renderApp({
      path: '/settings',
      routes: { 'GET /api/admin/settings': () => ({ timeZone: 'Somewhere/Unlisted' }) },
    });
    expect((await timeZone()).value).toBe('Somewhere/Unlisted');
  });

  it('notes a stopped plugin', async () => {
    await renderApp({
      path: '/settings/commands',
      plugins: [pluginInfo('commands', { state: 'disabled', enabled: false })],
      routes: pluginRoutes('commands'),
    });
    expect(await screen.findByText(/isn't running/)).toBeTruthy();
    expect(await screen.findByLabelText('Greeting')).toBeTruthy();
  });

  it('selecting another entry with a dirty form asks; Keep editing keeps the draft', async () => {
    const app = await renderApp({
      path: '/settings/commands',
      plugins,
      routes: { ...zoneRoutes(), ...pluginRoutes('commands'), ...pluginRoutes('stream') },
    });
    const greeting = await screen.findByLabelText<HTMLInputElement>('Greeting');
    await userEvent.type(greeting, '!');
    await userEvent.click(within(await settingsList()).getByRole('link', { name: 'Stream' }));
    await screen.findByRole('dialog', { name: 'Save your changes?' });
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(app.history.location.pathname).toBe('/settings/commands');
    expect(screen.getByLabelText<HTMLInputElement>('Greeting').value).toBe('hi!');
  });

  it("a platform plugin's entry shows the Accounts link and no form", async () => {
    const app = await renderApp({
      path: '/settings/twitch',
      plugins: [pluginInfo('twitch', { accounts: true, hasSettings: true })],
      routes: pluginRoutes('twitch'),
    });
    const surface = await screen.findByRole('region', { name: 'Twitch' });
    const link = within(surface).getByRole('link', { name: 'Accounts' });
    expect(link.getAttribute('href')).toBe('/admin/accounts');
    expect(screen.queryByLabelText('Greeting')).toBeNull();
    expect(app.requests.some((request) => request.path.startsWith('/api/plugins/twitch'))).toBe(
      false,
    );
  });

  it("a stopped plugin's entry is a working link to its form, also with hasSettings unknown", async () => {
    const app = await renderApp({
      path: '/settings',
      plugins: [
        pluginInfo('commands', { state: 'disabled', enabled: false }),
        pluginInfo('stream', { state: 'disabled', enabled: false, hasSettings: undefined }),
      ],
      routes: { ...zoneRoutes(), ...pluginRoutes('commands'), ...pluginRoutes('stream') },
    });
    const list = await settingsList();
    for (const name of ['Commands', 'Stream']) {
      // The name carries the muted "Stopped" hint.
      const link = within(list).getByRole('link', { name: new RegExp(`^${name}`) });
      expect(link.dataset.disabled).toBeUndefined();
      expect(link.getAttribute('aria-disabled')).not.toBe('true');
    }
    await userEvent.click(within(list).getByRole('link', { name: /^Commands/ }));
    await waitFor(() => {
      expect(app.history.location.pathname).toBe('/settings/commands');
    });
    expect(await screen.findByLabelText('Greeting')).toBeTruthy();
  });

  it('phones: General opened from the list does not outlive navigation; Back returns to the list', async () => {
    const app = await renderApp({ path: '/settings', plugins, routes: zoneRoutes() });
    const list = await settingsList();
    const shown = () => list.closest('[data-show]')?.getAttribute('data-show');
    expect(shown()).toBe('list');
    await userEvent.click(within(list).getByRole('link', { name: 'General' }));
    await waitFor(() => {
      expect(shown()).toBe('detail');
    });
    app.history.back();
    await waitFor(() => {
      expect(shown()).toBe('list');
    });
    await userEvent.click(within(list).getByRole('link', { name: 'General' }));
    await waitFor(() => {
      expect(shown()).toBe('detail');
    });
    // Reaching /settings again (a pin, the sidebar) shows the list.
    app.history.push('/settings');
    await waitFor(() => {
      expect(shown()).toBe('list');
    });
  });

  it('phones: the back link with a dirty form asks exactly once', async () => {
    const app = await renderApp({
      path: '/settings/commands',
      plugins,
      routes: { ...zoneRoutes(), ...pluginRoutes('commands') },
    });
    await userEvent.type(await screen.findByLabelText('Greeting'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('dialog', { name: 'Save your changes?' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(app.history.location.pathname).toBe('/settings');
    });
    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
  });

  it('a failed settings load shows LoadFailed and Retry refetches', async () => {
    let fail = true;
    await renderApp({
      path: '/settings/commands',
      plugins,
      routes: {
        ...pluginRoutes('commands'),
        'GET /api/plugins/commands/settings': () =>
          fail
            ? apiError(500, 'internal', 'boom')
            : { values: { greeting: 'hi' }, schema: { type: 'object', properties: {} } },
      },
    });
    expect(await screen.findByText("Couldn't load the settings.")).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.queryByText("Couldn't load the settings.")).toBeNull();
    });
  });

  it('General: a failed instance-settings load shows LoadFailed', async () => {
    await renderApp({
      path: '/settings',
      routes: { 'GET /api/admin/settings': () => apiError(500, 'internal', 'boom') },
    });
    expect(await screen.findByText("Couldn't load the settings.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('a plugin settings page shows a spinner, not the generated form, before the plugin list arrives', async () => {
    let release: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    await renderApp({
      path: '/settings/commands',
      routes: {
        ...pluginRoutes('commands'),
        'GET /api/plugins': async () => {
          await ready;
          return { plugins, problems: [] };
        },
      },
    });
    expect(await screen.findByRole('status', { name: 'Loading settings' })).toBeTruthy();
    expect(screen.queryByLabelText('Greeting')).toBeNull();
    release();
    expect(await screen.findByLabelText('Greeting')).toBeTruthy();
  });

  it('is for owners only', async () => {
    await renderApp({ path: '/settings', user: modUser });
    expect(await screen.findByText('This page is for owners.')).toBeTruthy();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('link', { name: 'Settings' })).toBeNull();
  });
});
