// @vitest-environment happy-dom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PanelUser } from '@petalbot/sdk';
import { renderPluginUi } from '@petalbot/testing/ui';
import panel from '../src/panel.tsx';

const Page = panel.pages.find((page) => page.path === 'balances')?.component ?? (() => null);

const earning = {
  enabled: false,
  amount: 10,
  minutes: 5,
  chatterBonus: 0,
  subscriberBonus: 0,
};
const currency = (id: string, name: string, more = {}) => ({
  id,
  name,
  singular: name.toLowerCase().replace(/s$/, ''),
  plural: name.toLowerCase(),
  group: null,
  gifts: true,
  modsAdjust: false,
  earning,
  archived: false,
  isDefault: false,
  holders: 2,
  ...more,
});
const PETALS = currency('c1', 'Petals', { isDefault: true });
const SEEDS = currency('c2', 'Seeds');
const viewer = (id: string, login: string) => ({
  id,
  login,
  displayName: login.charAt(0).toUpperCase() + login.slice(1),
  platform: 'twitch',
  connection: 'twitch:robin',
});
const KIM = viewer('u2', 'kim');
const ROBIN = viewer('u1', 'robin');
const connection = {
  id: 'twitch:robin',
  platform: 'twitch',
  channel: 'robin',
  displayName: 'Robin',
  isDefault: true,
  capabilities: [],
  platformLabel: 'Twitch',
  accent: '#a970ff',
  bot: null,
};
const page = (more = {}) => ({
  ok: true,
  entries: [
    { rank: 1, user: ROBIN, amount: 1200, updatedAt: Date.now() - 120_000 },
    { rank: 2, user: KIM, amount: 300, updatedAt: Date.now() - 3_600_000 },
  ],
  holders: 2,
  total: 1500,
  more: false,
  ...more,
});

const mod: PanelUser = { id: 'u-mod', name: 'mia', role: 'mod' };

async function open(
  options: { user?: PanelUser; unclaimed?: number; currencies?: unknown[]; more?: boolean } = {},
) {
  const ui = renderPluginUi(<Page />, options.user ? { user: options.user } : {});
  const { server } = ui;
  const answer = async (name: string, value: unknown) => {
    await waitFor(() => {
      expect(server.calls(name)).toHaveLength(1);
    });
    act(() => {
      server.answer(name, value);
    });
  };
  await answer('currency.currencies', options.currencies ?? [PETALS, SEEDS]);
  if (options.user?.role === 'mod') await answer('core.permissions', { mods: {} });
  await answer('currency.balances', page({ more: options.more ?? false }));
  await answer('currency.unclaimed', {
    ok: true,
    entries: [],
    count: options.unclaimed ?? 0,
    more: false,
  });
  await answer('chat.connections', [connection]);
  await screen.findByText('Robin');
  return ui;
}

/** The balances table's scrolling region (the surface around it is named Balances too). */
const table = () => {
  const region = document.querySelector<HTMLElement>('[role="region"][aria-label="Balances"]');
  if (region === null) throw new Error('no balances table');
  return region;
};

async function selectKim(server: Awaited<ReturnType<typeof open>>['server']) {
  await userEvent.click(within(table()).getByRole('button', { name: 'Kim' }));
  await waitFor(() => {
    expect(server.calls('currency.balance')).toHaveLength(1);
  });
  act(() => {
    server.answer('currency.balance', { ok: true, balance: 300 });
    server.answer('currency.viewerCurrencies', [
      { currency: 'c1', name: 'Petals', amount: 300 },
      { currency: 'c2', name: 'Seeds', amount: 4 },
    ]);
    server.answer('currency.history', {
      entries: [
        {
          id: 9,
          delta: 500,
          after: 300,
          kind: 'add',
          actor: { kind: 'user', user: { id: 'u-owner', name: 'robin', role: 'owner' } },
          reason: 'raffle win',
          at: Date.now(),
        },
      ],
      more: true,
    });
  });
  await screen.findByText(/raffle win/);
  return screen.getByRole('region', { name: 'Kim' });
}

describe('Balances page', () => {
  beforeEach(() => {
    // The page keeps its currency in the URL.
    window.history.replaceState(null, '', '/');
  });

  it('lists balances with rank, platform and the total', async () => {
    const { server } = await open();
    expect(server.calls('currency.balances')[0]?.input).toEqual({ currency: 'c1', limit: 50 });
    const robin = within(table()).getAllByRole('row')[1] ?? document.body;
    expect(within(robin).getByText('1')).toBeTruthy();
    expect(await within(robin).findByRole('img', { name: 'Twitch' })).toBeTruthy();
    expect(within(robin).getByText('1,200')).toBeTruthy();
  });

  it('loads 50 more', async () => {
    const { server } = await open({ more: true });
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => {
      expect(server.calls('currency.balances').at(-1)?.input).toEqual({
        currency: 'c1',
        limit: 100,
      });
    });
  });

  it('filters on the server', async () => {
    const { server } = await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter viewers' }), 'kim');
    await waitFor(() => {
      expect(server.calls('currency.balances').at(-1)?.input).toEqual({
        currency: 'c1',
        search: 'kim',
        limit: 50,
      });
    });
  });

  it('shows Adjust only with adjust rights', async () => {
    const asMod = await open({ user: mod });
    await selectKim(asMod.server);
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    expect(
      screen.getByText("Mods can't adjust Petals balances (Viewers > Currencies).", {
        exact: false,
      }),
    ).toBeTruthy();
    asMod.unmount();
    const asOwner = await open();
    await selectKim(asOwner.server);
    expect(screen.getByRole('button', { name: 'Apply' })).toBeTruthy();
  });

  it('adjusts with mode, amount and reason', async () => {
    const { server } = await open();
    const card = await selectKim(server);
    await userEvent.selectOptions(within(card).getByRole('combobox', { name: 'Change' }), 'set');
    await userEvent.type(within(card).getByRole('spinbutton', { name: 'Amount' }), '42');
    await userEvent.type(within(card).getByRole('textbox', { name: 'Reason' }), 'fix');
    await userEvent.click(within(card).getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      expect(server.calls('currency.adjust')).toHaveLength(1);
    });
    expect(server.calls('currency.adjust')[0]?.input).toEqual({
      currency: 'c1',
      viewer: KIM,
      mode: 'set',
      amount: 42,
      reason: 'fix',
    });
  });

  it('switches to another currency the viewer holds', async () => {
    const { server } = await open();
    const card = await selectKim(server);
    await userEvent.click(await within(card).findByRole('button', { name: /Seeds/ }));
    await waitFor(() => {
      expect(server.calls('currency.balances').at(-1)?.input).toEqual({
        currency: 'c2',
        limit: 50,
      });
    });
    // The same viewer stays selected, now in Seeds.
    expect(screen.getByRole('region', { name: 'Kim' })).toBeTruthy();
    await waitFor(() => {
      expect(server.calls('currency.balance').at(-1)?.input).toEqual({
        currency: 'c2',
        viewer: KIM,
      });
    });
  });

  it('pages the history with Older', async () => {
    const { server } = await open();
    await selectKim(server);
    const history = screen.getByRole('region', { name: 'History' });
    expect(within(history).getByText('Added by robin - "raffle win"')).toBeTruthy();
    await userEvent.click(within(history).getByRole('button', { name: 'Older' }));
    await waitFor(() => {
      expect(server.calls('currency.history').at(-1)?.input).toMatchObject({ before: 9 });
    });
  });

  it('looks up a viewer who has none yet', async () => {
    const { server } = await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter viewers' }), 'newbie');
    await waitFor(() => {
      expect(server.calls('currency.balances').at(-1)?.input).toMatchObject({ search: 'newbie' });
    });
    act(() => {
      server.answer('currency.balances', page({ entries: [] }));
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Look up newbie' }));
    await waitFor(() => {
      expect(server.calls('chat.findViewer')).toHaveLength(1);
    });
    expect(server.calls('chat.findViewer')[0]?.input).toEqual({
      connection: 'twitch:robin',
      name: 'newbie',
    });
    act(() => {
      server.answer('chat.findViewer', { ok: true, ...viewer('u9', 'newbie') });
    });
    expect(await screen.findByRole('region', { name: 'Newbie' })).toBeTruthy();
  });

  it('looks a viewer up on every connection until one has them', async () => {
    const { server } = await open();
    act(() => {
      server.emit('chat.connectionsChanged', {});
    });
    await waitFor(() => {
      expect(server.calls('chat.connections').length).toBeGreaterThan(1);
    });
    act(() => {
      server.answer('chat.connections', [
        connection,
        {
          ...connection,
          id: 'test:chat',
          platform: 'test',
          isDefault: false,
          platformLabel: 'Test chat',
        },
      ]);
    });
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter viewers' }), 'testsub');
    await waitFor(() => {
      expect(server.calls('currency.balances').at(-1)?.input).toMatchObject({ search: 'testsub' });
    });
    act(() => {
      server.answer('currency.balances', page({ entries: [] }));
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Look up testsub' }));
    await waitFor(() => {
      expect(server.calls('chat.findViewer')).toHaveLength(1);
    });
    act(() => {
      server.answer('chat.findViewer', {
        ok: false,
        reason: 'not-found',
        error: { code: 'viewer-not-found', name: 'testsub' },
      });
    });
    await waitFor(() => {
      expect(server.calls('chat.findViewer')).toHaveLength(2);
    });
    expect(server.calls('chat.findViewer')[1]?.input).toEqual({
      connection: 'test:chat',
      name: 'testsub',
    });
  });

  it('says what a removal took', async () => {
    const { server } = await open();
    const card = await selectKim(server);
    await userEvent.selectOptions(within(card).getByRole('combobox', { name: 'Change' }), 'remove');
    await userEvent.type(within(card).getByRole('spinbutton', { name: 'Amount' }), '500');
    await userEvent.click(within(card).getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      expect(server.calls('currency.adjust')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.adjust', { ok: true, balance: 0 });
    });
    expect(await screen.findByText('Removed 300 petals from Kim (all they had)')).toBeTruthy();
  });

  it('deletes an unclaimed balance after asking', async () => {
    const { server } = await open({ unclaimed: 1 });
    await userEvent.click(screen.getByRole('button', { name: /Unclaimed/ }));
    await waitFor(() => {
      expect(server.calls('currency.unclaimed').length).toBeGreaterThan(1);
    });
    act(() => {
      server.answer('currency.unclaimed', {
        ok: true,
        entries: [
          { platform: 'twitch', login: 'oldname', displayName: null, amount: 40, since: 0 },
        ],
        count: 1,
        more: false,
      });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Assign...' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete...' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete 40 petals waiting for oldname?',
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(server.calls('currency.removeUnclaimed')).toHaveLength(1);
    });
  });

  it('keeps the currency picker in the table card', async () => {
    await open();
    const card = table().closest('section') ?? document.createElement('section');
    expect(within(card).getByRole('button', { name: 'Currency: Petals' })).toBeTruthy();
  });

  it('assigns from the row popover and says so', async () => {
    const { server } = await open({ unclaimed: 1 });
    await userEvent.click(screen.getByRole('button', { name: /Unclaimed/ }));
    await waitFor(() => {
      expect(server.calls('currency.unclaimed').length).toBeGreaterThan(1);
    });
    act(() => {
      server.answer('currency.unclaimed', {
        ok: true,
        entries: [
          { platform: 'twitch', login: 'oldname', displayName: null, amount: 40, since: 0 },
        ],
        count: 1,
        more: false,
      });
    });
    expect(screen.queryByRole('textbox', { name: 'Assign oldname to' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Assign...' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Assign oldname to' }), 'nobody');
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => {
      expect(server.calls('chat.findViewer')).toHaveLength(1);
    });
    act(() => {
      server.answer('chat.findViewer', {
        ok: false,
        reason: 'not-found',
        error: { code: 'viewer-not-found', name: 'nobody' },
      });
    });
    expect(await screen.findByText('No viewer called nobody')).toBeTruthy();
    // The popover stays with the typed name.
    expect(screen.getByRole('textbox', { name: 'Assign oldname to' })).toHaveProperty(
      'value',
      'nobody',
    );
    const name = screen.getByRole('textbox', { name: 'Assign oldname to' });
    await userEvent.clear(name);
    await userEvent.type(name, 'kim');
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => {
      expect(server.calls('chat.findViewer')).toHaveLength(2);
    });
    act(() => {
      server.answer('chat.findViewer', { ok: true, ...KIM });
    });
    await waitFor(() => {
      expect(server.calls('currency.assignUnclaimed')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.assignUnclaimed', { ok: true, balance: 340 });
    });
    expect(await screen.findByText('Assigned 40 petals to Kim')).toBeTruthy();
  });

  it('offers unclaimed balances only while there are any', async () => {
    const without = await open();
    expect(screen.queryByRole('button', { name: /Unclaimed/ })).toBeNull();
    without.unmount();
    const { server } = await open({ unclaimed: 3 });
    await userEvent.click(screen.getByRole('button', { name: /Unclaimed/ }));
    await waitFor(() => {
      expect(server.calls('currency.unclaimed').at(-1)?.input).toEqual({
        currency: 'c1',
        limit: 50,
      });
    });
    act(() => {
      server.answer('currency.unclaimed', {
        ok: true,
        entries: [
          { platform: 'twitch', login: 'oldname', displayName: null, amount: 40, since: 0 },
        ],
        count: 3,
        more: false,
      });
    });
    expect(await screen.findByText('oldname')).toBeTruthy();
  });

  it('assigns an unclaimed balance to a viewer found by name', async () => {
    const { server } = await open({ unclaimed: 1 });
    await userEvent.click(screen.getByRole('button', { name: /Unclaimed/ }));
    await waitFor(() => {
      expect(server.calls('currency.unclaimed').length).toBeGreaterThan(1);
    });
    act(() => {
      server.answer('currency.unclaimed', {
        ok: true,
        entries: [
          { platform: 'twitch', login: 'oldname', displayName: null, amount: 40, since: 0 },
        ],
        count: 1,
        more: false,
      });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Assign...' }));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Assign oldname to' }), 'kim');
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => {
      expect(server.calls('chat.findViewer')).toHaveLength(1);
    });
    expect(server.calls('chat.findViewer')[0]?.input).toEqual({
      connection: 'twitch:robin',
      name: 'kim',
    });
    act(() => {
      server.answer('chat.findViewer', { ok: true, ...KIM });
    });
    await waitFor(() => {
      expect(server.calls('currency.assignUnclaimed')).toHaveLength(1);
    });
    expect(server.calls('currency.assignUnclaimed')[0]?.input).toEqual({
      currency: 'c1',
      platform: 'twitch',
      login: 'oldname',
      viewer: KIM,
    });
  });

  it('summary line shows viewers, total and earning', async () => {
    const { unmount } = await open();
    expect(screen.getByText('2 viewers - 1,500 petals - earning off')).toBeTruthy();
    unmount();
    const earns = currency('c1', 'Petals', {
      isDefault: true,
      earning: { ...earning, enabled: true, chatterBonus: 2, subscriberBonus: 3 },
    });
    await open({ currencies: [earns, SEEDS] });
    expect(
      screen.getByText(
        '2 viewers - 1,500 petals - earn 10 every 5 min (+2 chatters, +3 subscribers)',
      ),
    ).toBeTruthy();
    const summary = screen.getByText(/^2 viewers/).parentElement ?? document.body;
    expect(within(summary).getByText('Default')).toBeTruthy();
  });

  it('summary stays the whole currency while filtering', async () => {
    const { server } = await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter viewers' }), 'kim');
    await waitFor(() => {
      expect(server.calls('currency.balances').at(-1)?.input).toMatchObject({ search: 'kim' });
    });
    act(() => {
      server.answer('currency.balances', page({ entries: [page().entries[1]] }));
    });
    await waitFor(() => {
      expect(within(table()).queryByText('Robin')).toBeNull();
    });
    expect(screen.getByText('2 viewers - 1,500 petals - earning off')).toBeTruthy();
  });

  it('filtered empty shows No matches and Look up', async () => {
    const { server } = await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter viewers' }), 'zed');
    await waitFor(() => {
      expect(server.calls('currency.balances').at(-1)?.input).toMatchObject({ search: 'zed' });
    });
    act(() => {
      server.answer('currency.balances', page({ entries: [] }));
    });
    expect(await screen.findByText('No matches')).toBeTruthy();
    expect(screen.getByText('No viewer matches "zed".')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Look up zed' })).toBeTruthy();
  });

  it('balances failure shows LoadFailed with retry', async () => {
    const { server } = renderPluginUi(<Page />);
    await waitFor(() => {
      expect(server.calls('currency.currencies')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.currencies', [PETALS, SEEDS]);
    });
    await waitFor(() => {
      expect(server.calls('currency.balances')).toHaveLength(1);
    });
    act(() => {
      server.fail('currency.balances', 'internal', 'Boom');
    });
    expect(await screen.findByText("Couldn't load balances.")).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(server.calls('currency.balances')).toHaveLength(2);
    });
  });

  it('selecting a viewer marks the row aria-current', async () => {
    const { server } = await open();
    expect(screen.getByText('Select a viewer to see their balance and history.')).toBeTruthy();
    await selectKim(server);
    const kim = within(table()).getByRole('button', { name: 'Kim' });
    expect(kim.getAttribute('aria-current')).toBe('true');
    expect(kim.closest('tr')?.getAttribute('aria-selected')).toBeNull();
    expect(
      within(table()).getByRole('button', { name: 'Robin' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('Unclaimed segment only while some exist', async () => {
    const without = await open();
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
    without.unmount();
    await open({ unclaimed: 2 });
    const show = screen.getByRole('group', { name: 'Show' });
    expect(within(show).getByRole('button', { name: 'Accounts' })).toBeTruthy();
    expect(within(show).getByRole('button', { name: 'Unclaimed (2)' })).toBeTruthy();
  });

  it("numbers don't vanish while the filter settles", async () => {
    const { server } = await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter viewers' }), 'kim');
    await waitFor(() => {
      expect(server.calls('currency.balances').at(-1)?.input).toMatchObject({ search: 'kim' });
    });
    // Not answered yet: the old rows stay.
    expect(within(table()).getByText('1,200')).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Loading balances' })).toBeNull();
  });
});
