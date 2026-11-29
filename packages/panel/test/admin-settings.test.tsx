import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { modUser, pluginInfo, renderApp } from './harness.tsx';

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
    await screen.findByRole('dialog', { name: 'Discard unsaved changes?' });
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(app.history.location.pathname).toBe('/settings');
    expect((await timeZone()).value).toBe('Europe/Berlin');
    // A sidebar link asks too.
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await userEvent.click(within(nav).getByRole('link', { name: 'Dashboard' }));
    expect(await screen.findByRole('dialog', { name: 'Discard unsaved changes?' })).toBeTruthy();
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
    expect(
      await screen.findByText('Commands is not running. Changes apply when it starts.'),
    ).toBeTruthy();
    expect(await screen.findByLabelText('Greeting')).toBeTruthy();
  });

  it('is for owners only', async () => {
    await renderApp({ path: '/settings', user: modUser });
    expect(await screen.findByText('This page is for owners.')).toBeTruthy();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('link', { name: 'Settings' })).toBeNull();
  });

  it('is linked from the System group', async () => {
    await renderApp({ path: '/', routes: zoneRoutes() });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    await userEvent.click(within(nav).getByRole('button', { name: /^System/ }));
    expect(within(nav).getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe(
      '/settings',
    );
  });
});
