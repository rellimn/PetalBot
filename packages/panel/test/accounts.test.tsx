import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { defineContract } from '@petalbot/sdk';
import { definePanel } from '@petalbot/ui-sdk';
import { apiError, modUser, pluginInfo, renderApp } from './harness.tsx';

const platform = definePanel(defineContract({ id: 'twitch', version: '1.0.0' }), {
  accounts: () => <p>twitch accounts section</p>,
});

describe('System > Accounts', () => {
  it('a running platform renders its accounts component', async () => {
    await renderApp({
      path: '/admin/accounts',
      plugins: [pluginInfo('twitch', { accounts: true }), pluginInfo('chat')],
      panels: { twitch: platform },
    });
    expect(await screen.findByText('twitch accounts section')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Twitch' })).toBeTruthy();
  });

  it('a disabled platform shows its surface with the not-running note', async () => {
    await renderApp({
      path: '/admin/accounts',
      plugins: [
        pluginInfo('twitch', {
          accounts: true,
          state: 'disabled',
          enabled: false,
          panel: undefined,
        }),
      ],
    });
    expect(await screen.findByText(/isn't running, so its accounts can't connect/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Twitch' })).toBeTruthy();
  });

  it("no platform shows No platforms and owners get the Plugins link, mods don't", async () => {
    const owner = await renderApp({ path: '/admin/accounts', plugins: [pluginInfo('chat')] });
    expect(await screen.findByText('No platforms')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Open Plugins' }));
    expect(owner.history.location.pathname).toBe('/admin/plugins');
  });

  it('mods get no Plugins link on No platforms', async () => {
    await renderApp({ path: '/admin/accounts', plugins: [pluginInfo('chat')], user: modUser });
    expect(await screen.findByText('No platforms')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open Plugins' })).toBeNull();
  });

  it('a failed plugin list shows LoadFailed and Retry refreshes', async () => {
    let fail = true;
    await renderApp({
      path: '/admin/accounts',
      panels: { twitch: platform },
      routes: {
        'GET /api/plugins': () =>
          fail
            ? apiError(500, 'internal', 'boom')
            : { plugins: [pluginInfo('twitch', { accounts: true })], problems: [] },
      },
    });
    expect(await screen.findByText("Couldn't load the plugins.")).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('twitch accounts section')).toBeTruthy();
  });
});
