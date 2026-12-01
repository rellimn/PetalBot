import { screen, waitFor } from '@testing-library/react';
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
    // Its surface stays, without the (unloaded) accounts section.
    expect(await screen.findByRole('region', { name: 'Twitch' })).toBeTruthy();
    expect(screen.queryByText('twitch accounts section')).toBeNull();
  });

  it('no platform: owners get the Plugins link', async () => {
    const owner = await renderApp({ path: '/admin/accounts', plugins: [pluginInfo('chat')] });
    await userEvent.click(await screen.findByRole('button', { name: 'Open Plugins' }));
    expect(owner.history.location.pathname).toBe('/admin/plugins');
  });

  it('no platform: mods get no Plugins link', async () => {
    await renderApp({ path: '/admin/accounts', plugins: [pluginInfo('chat')], user: modUser });
    expect(await screen.findByRole('heading', { name: 'Accounts', level: 1 })).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: /^Loading/ })).toBeNull();
    });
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
