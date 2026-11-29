// @vitest-environment happy-dom
/**
 * The Twitch page against a fake server: accounts, the redirect URL, the bot role warning,
 * connect links, disconnect, live refresh and the OAuth result toast.
 */
import { act, screen, within, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import type { TwitchStatus } from '../src/contract.ts';
import panel from '../src/panel.tsx';

const TwitchPage = panel.pages[0]?.component ?? (() => null);
const REDIRECT = 'http://localhost:5173/api/p/twitch/auth/callback';

const status = (overrides: Partial<TwitchStatus> = {}): TwitchStatus => ({
  configured: true,
  credentialsRejected: false,
  redirectUrl: REDIRECT,
  broadcaster: {
    id: '1',
    login: 'robin',
    displayName: 'Robin',
    state: 'connected',
    missingScopes: [],
  },
  bot: {
    id: '2',
    login: 'petalbot',
    displayName: 'PetalBot',
    state: 'reconnect-required',
    missingScopes: [],
  },
  botRole: 'moderator',
  eventSub: { broadcaster: 'connected', bot: 'off' },
  ...overrides,
});

async function renderPage(answer: TwitchStatus, user?: Parameters<typeof renderPluginUi>[1]) {
  const rendered = renderPluginUi(<TwitchPage />, user);
  await waitFor(() => {
    expect(rendered.server.calls('twitch.status')).toHaveLength(1);
  });
  act(() => {
    rendered.server.answer('twitch.status', answer);
  });
  await screen.findByText('Application');
  return rendered;
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Twitch page', () => {
  it('is the Accounts page in the System group', () => {
    expect(panel.pages[0]).toMatchObject({ path: 'accounts', title: 'Accounts', group: 'system' });
  });

  it('shows both accounts and the redirect URL', async () => {
    await renderPage(status());
    expect(screen.getByText('Robin')).toBeTruthy();
    expect(screen.getByText('PetalBot')).toBeTruthy();
    expect(screen.getByText('Reconnect required')).toBeTruthy();
    expect(screen.getByText(REDIRECT)).toBeTruthy();
    // Troubleshooting page: the healthy state is explicit too.
    expect(screen.getByText('Robin').parentElement?.textContent).toContain('Connected');
    // Each account card also says whether its live events connection is up; no separate card.
    const card = (name: string) => within(screen.getByRole('region', { name }));
    expect(card('Broadcaster').getByText('Events').parentElement?.textContent).toBe(
      'Events Connected',
    );
    expect(card('Bot').getByText('Events').parentElement?.textContent).toBe('Events Off');
    expect(screen.queryByRole('region', { name: 'EventSub' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Client ID and secret' }).getAttribute('href')).toBe(
      '/settings/twitch',
    );
  });

  it('connect links navigate to the start route', async () => {
    await renderPage(status({ bot: null, botRole: null }));
    expect(screen.getByRole('link', { name: 'Connect bot' }).getAttribute('href')).toBe(
      '/api/p/twitch/auth/start?account=bot',
    );
    expect(screen.getByRole('link', { name: 'Reconnect broadcaster' }).getAttribute('href')).toBe(
      '/api/p/twitch/auth/start?account=broadcaster',
    );
    expect(screen.getByText('Connect a bot account to enable chat')).toBeTruthy();
  });

  it('says when the application is not configured', async () => {
    await renderPage(status({ configured: false, broadcaster: null, bot: null, botRole: null }));
    expect(screen.getByText(/Not configured/)).toBeTruthy();
  });

  it('says when Twitch rejected the credentials', async () => {
    await renderPage(status({ credentialsRejected: true }));
    expect(
      screen.getByText(
        'Twitch rejected the client ID or secret. Save the current ones from your Twitch application',
      ),
    ).toBeTruthy();
  });

  it('warns when the bot is not a moderator', async () => {
    await renderPage(status({ botRole: 'vip' }));
    expect(
      screen.getByText('Bot is not a moderator: lower chat rate limit, no timeouts or deletions'),
    ).toBeTruthy();
  });

  it('disconnect asks for confirmation and calls the RPC', async () => {
    const { server } = await renderPage(status());
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect bot' }));
    expect(server.calls('twitch.disconnect')).toHaveLength(0);
    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    await waitFor(() => {
      expect(server.calls('twitch.disconnect').at(-1)).toMatchObject({
        input: { account: 'bot' },
      });
    });
  });

  it('mods see no account controls', async () => {
    await renderPage(status({ bot: null, botRole: null }), {
      user: { id: 'm', name: 'Mod', role: 'mod' },
    });
    expect(screen.getByText('Robin')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Connect bot' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disconnect broadcaster' })).toBeNull();
    expect(screen.getByText("Mods can't connect accounts (Admin > Permissions).")).toBeTruthy();
  });

  it('shows account controls to mods with Connect accounts', async () => {
    const { server } = await renderPage(status({ bot: null, botRole: null }), {
      user: { id: 'm', name: 'Mod', role: 'mod' },
    });
    await waitFor(() => {
      expect(server.calls('core.permissions')).toHaveLength(1);
    });
    act(() => {
      server.answer('core.permissions', { mods: { 'twitch.connectAccounts': true } });
    });
    expect(await screen.findByRole('link', { name: 'Connect bot' })).toBeTruthy();
  });

  it('refreshes on twitch.connectionChanged', async () => {
    const { server } = await renderPage(status());
    act(() => {
      server.emit('twitch.connectionChanged', {});
    });
    await waitFor(() => {
      expect(server.calls('twitch.status')).toHaveLength(2);
    });
  });

  it('toasts the OAuth result once and cleans the URL', async () => {
    window.history.replaceState(null, '', '/p/twitch/accounts?error=same-account');
    await renderPage(status());
    expect(
      await screen.findByText('Use a different Twitch account for the bot and the broadcaster'),
    ).toBeTruthy();
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/p/twitch/accounts');
  });

  it('toasts a connected account', async () => {
    window.history.replaceState(null, '', '/p/twitch/accounts?connected=bot');
    await renderPage(status());
    expect(await screen.findByText('Connected the bot account')).toBeTruthy();
  });

  it('says which scopes an account is missing', async () => {
    await renderPage(
      status({
        bot: {
          id: '2',
          login: 'petalbot',
          displayName: 'PetalBot',
          state: 'connected',
          missingScopes: ['moderator:read:chatters'],
        },
      }),
    );
    expect(
      screen.getByText('Reconnect the bot so it can see who is in chat (moderator:read:chatters).'),
    ).toBeTruthy();
    expect(screen.queryByText(/Reconnect the broadcaster/)).toBeNull();
  });

  it('asks mods without Connect accounts to get the streamer to reconnect', async () => {
    await renderPage(
      status({
        bot: {
          id: '2',
          login: 'petalbot',
          displayName: 'PetalBot',
          state: 'connected',
          missingScopes: ['moderator:read:chatters', 'user:new:thing'],
        },
      }),
      { user: { id: 'm', name: 'Mod', role: 'mod' } },
    );
    expect(
      screen.getByText(
        'Ask the streamer to reconnect the bot so it can see who is in chat (moderator:read:chatters) and user:new:thing.',
      ),
    ).toBeTruthy();
  });
});
