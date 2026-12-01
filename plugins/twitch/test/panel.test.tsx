// @vitest-environment happy-dom
/**
 * Twitch's section on System > Accounts against a fake server: who may connect, Connect before
 * the application is set up, disconnect, live refresh and the OAuth result toast.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { PanelUser } from '@petalbot/sdk';
import { checkPanelDefinition } from '@petalbot/ui-sdk';
import { renderPluginUi } from '@petalbot/testing/ui';
import type { TwitchStatus } from '../src/contract.ts';
import panel from '../src/panel.tsx';

const TwitchAccounts = panel.accounts ?? (() => null);
const REDIRECT = 'http://localhost:5173/api/p/twitch/auth/callback';
const mod: PanelUser = { id: 'm', name: 'Mod', role: 'mod' };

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

const connected = (id: string, displayName: string) => ({
  id,
  login: displayName.toLowerCase(),
  displayName,
  state: 'connected' as const,
  missingScopes: [],
});

const http: string[] = [];
const answerHttp = (method: string, path: string): unknown => {
  http.push(`${method} ${path}`);
  if (path.endsWith('/settings')) return { values: { clientId: 'abc' }, schema: null };
  if (path.endsWith('/secrets')) {
    return { secrets: [{ name: 'clientSecret', label: 'Client secret', set: true }] };
  }
  return {};
};

async function renderSection(answer: TwitchStatus, user?: PanelUser) {
  const rendered = renderPluginUi(<TwitchAccounts />, {
    ...(user ? { user } : {}),
    http: answerHttp,
  });
  await waitFor(() => {
    expect(rendered.server.calls('twitch.status')).toHaveLength(1);
  });
  act(() => {
    rendered.server.answer('twitch.status', answer);
  });
  await screen.findByRole('region', { name: 'Twitch accounts' });
  return rendered;
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
  http.length = 0;
});

describe('Twitch on Accounts', () => {
  it('is an accounts section with a redirect from the old page', () => {
    const checked = checkPanelDefinition(panel, 'twitch');
    expect(checked.pages).toEqual([]);
    expect(checked.accounts).toBeTypeOf('function');
    expect(checked.redirects).toEqual({ accounts: '/admin/accounts' });
  });

  it('an unknown or __proto__ error shows the generic failure toast', async () => {
    window.history.replaceState(null, '', '/admin/accounts?error=__proto__');
    await renderSection(status());
    // The generic failure (danger tone, a real title), not a lookup on Object.prototype.
    const toast = await waitFor(() => {
      const shown = document.querySelector('[data-tone="danger"]');
      expect(shown).not.toBeNull();
      return shown;
    });
    expect(toast?.textContent).toMatch(/\w/);
    expect(toast?.textContent).not.toMatch(/object|function/i);
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/admin/accounts');
  });

  it('toasts the OAuth result once and cleans the URL', async () => {
    window.history.replaceState(null, '', '/admin/accounts?connected=bot');
    await renderSection(status());
    expect(await screen.findByText('Connected the bot account')).toBeTruthy();
    expect(window.location.search).toBe('');
  });

  it('Connect is disabled with its hint while not configured', async () => {
    await renderSection(status({ configured: false, broadcaster: null, bot: null, botRole: null }));
    const connect = screen.getByRole('button', { name: 'Connect bot' });
    expect((connect as HTMLButtonElement).disabled).toBe(true);
    const hint = document.getElementById(connect.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Connect bot' })).toBeNull();
  });

  it('connect links navigate to the start route once configured', async () => {
    await renderSection(status({ bot: null, botRole: null }));
    expect(screen.getByRole('link', { name: 'Connect bot' }).getAttribute('href')).toBe(
      '/api/p/twitch/auth/start?account=bot',
    );
  });

  it('Reconnect is a button only when needed, otherwise in the row menu', async () => {
    const scopes = ['moderator:read:chatters'];
    await renderSection(
      status({
        broadcaster: { ...connected('1', 'Robin'), missingScopes: scopes },
        bot: connected('2', 'PetalBot'),
      }),
    );
    // Missing scopes: the button shows.
    expect(screen.getByRole('link', { name: 'Reconnect broadcaster' }).getAttribute('href')).toBe(
      '/api/p/twitch/auth/start?account=broadcaster',
    );
    // A healthy login: no button, Reconnect is in the menu next to Disconnect.
    expect(screen.queryByRole('link', { name: 'Reconnect bot' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Bot actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Reconnect' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Disconnect...' })).toBeTruthy();
  });

  it('a login that needs a reconnect shows the button and keeps it out of the menu', async () => {
    await renderSection(status());
    // status(): the bot is 'reconnect-required'.
    expect(screen.getByRole('link', { name: 'Reconnect bot' }).getAttribute('href')).toBe(
      '/api/p/twitch/auth/start?account=bot',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Bot actions' }));
    await screen.findByRole('menuitem', { name: 'Disconnect...' });
    expect(screen.queryByRole('menuitem', { name: 'Reconnect' })).toBeNull();
  });

  it('a mod without Connect accounts sees no Connect, Reconnect or Disconnect and no Application rows', async () => {
    const { server } = await renderSection(status(), mod);
    await waitFor(() => {
      expect(server.calls('core.permissions')).toHaveLength(1);
    });
    act(() => {
      server.answer('core.permissions', { mods: {} });
    });
    expect(screen.queryByRole('link', { name: /Connect/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Broadcaster actions' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Client ID' })).toBeNull();
    expect(screen.queryByText(REDIRECT)).toBeNull();
    expect(http).toEqual([]);
  });

  it('shows account controls to mods with Connect accounts', async () => {
    const { server } = await renderSection(status({ bot: null, botRole: null }), mod);
    await waitFor(() => {
      expect(server.calls('core.permissions')).toHaveLength(1);
    });
    act(() => {
      server.answer('core.permissions', { mods: { 'twitch.connectAccounts': true } });
    });
    expect(await screen.findByRole('link', { name: 'Connect bot' })).toBeTruthy();
  });

  it('a mod sees "isn\'t set up" only while not configured', async () => {
    const first = await renderSection(status(), mod);
    expect(screen.queryByRole('heading', { name: 'Application' })).toBeNull();
    first.unmount();
    await renderSection(status({ configured: false, broadcaster: null, bot: null }), mod);
    expect(screen.getByRole('heading', { name: 'Application' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Client ID' })).toBeNull();
  });

  it('owners get the application rows', async () => {
    await renderSection(status());
    expect(await screen.findByRole('group', { name: 'Client ID' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Client secret' })).toBeTruthy();
    expect(screen.getByText(REDIRECT)).toBeTruthy();
  });

  it('Disconnect asks, then calls twitch.disconnect with the account', async () => {
    const { server } = await renderSection(status());
    await userEvent.click(screen.getByRole('button', { name: 'Bot actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Disconnect...' }));
    expect(server.calls('twitch.disconnect')).toHaveLength(0);
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => {
      expect(server.calls('twitch.disconnect').at(-1)).toMatchObject({
        input: { account: 'bot' },
      });
    });
  });

  it('refreshes on twitch.connectionChanged', async () => {
    const { server } = await renderSection(status());
    act(() => {
      server.emit('twitch.connectionChanged', {});
    });
    await waitFor(() => {
      expect(server.calls('twitch.status')).toHaveLength(2);
    });
  });
});
