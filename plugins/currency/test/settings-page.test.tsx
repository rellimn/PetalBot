// @vitest-environment happy-dom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { PanelUser } from '@petalbot/sdk';
import { renderPluginUi } from '@petalbot/testing/ui';
import { checkPanelDefinition } from '@petalbot/ui-sdk';
import panel from '../src/panel.tsx';

const Page = panel.pages[0]?.tabs?.find((tab) => tab.path === 'setup')?.component ?? (() => null);

const earning = { enabled: false, amount: 10, minutes: 5, chatterBonus: 0, subscriberBonus: 0 };
const currency = (id: string, name: string, more = {}) => ({
  id,
  name,
  singular: name.toLowerCase(),
  plural: `${name.toLowerCase()}s`,
  group: null,
  gifts: true,
  modsAdjust: false,
  earning,
  archived: false,
  isDefault: false,
  holders: 3,
  ...more,
});
const PETALS = currency('c1', 'Petals', { group: 'Main', isDefault: true });
const SEEDS = currency('c2', 'Seeds', { group: 'Fun' });
const OLD = currency('c3', 'Old', { archived: true });
const SETTINGS = { defaultCurrency: 'c1', retentionDays: 365, ignoreNames: ['nightbot'] };

const mod: PanelUser = { id: 'u-mod', name: 'mia', role: 'mod' };

async function open(options: { user?: PanelUser; grants?: Record<string, boolean> } = {}) {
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
  await answer('currency.currencies', [PETALS, SEEDS, OLD]);
  await answer('currency.settings', SETTINGS);
  if (options.user?.role === 'mod') {
    await answer('core.permissions', { mods: options.grants ?? {} });
  }
  await screen.findByRole('textbox', { name: 'Name' });
  return ui;
}

const list = () => screen.getByRole('navigation', { name: 'Currencies' });
/** Picks an item of a currency's "..." menu. */
const fromMenu = async (name: string, item: string) => {
  await userEvent.click(screen.getByRole('button', { name: `${name} actions` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(`^${item}`) }));
};
const menuItems = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name: `${name} actions` }));
  const items = await screen.findAllByRole('menuitem');
  return items.map((item) => item.textContent);
};
/** The shared leave dialog (it offers Save too while the changes can be saved). */
const guard = async () =>
  await screen.findByRole('dialog', { name: /^(Save your changes|Discard unsaved changes)\?$/ });

describe('Currency settings page', () => {
  it("puts New currency into the host's page header", async () => {
    await open();
    expect(
      within(screen.getByRole('banner', { name: 'Page actions' })).getByRole('button', {
        name: 'New currency',
      }),
    ).toBeTruthy();
  });

  it('lists currencies by group with archived ones last', async () => {
    await open();
    const headings = within(list())
      .getAllByRole('heading')
      .map((heading) => heading.textContent);
    expect(headings).toEqual(['Main', 'Fun', 'Archived']);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Petals');
  });

  it('saves a changed currency', async () => {
    const { server } = await open();
    const name = screen.getByRole('textbox', { name: 'Name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Blossoms');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('currency.update')).toHaveLength(1);
    });
    expect(server.calls('currency.update')[0]?.input).toMatchObject({
      id: 'c1',
      name: 'Blossoms',
      singular: 'petals',
      group: 'Main',
    });
  });

  it('asks before switching with unsaved edits', async () => {
    await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'x');
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Seeds');
  });

  it('switching currencies asks once and Keep editing keeps the draft', async () => {
    await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'x');
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    expect(await screen.findAllByRole('dialog')).toHaveLength(1);
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Petalsx');
  });

  it('New currency asks before dropping edits', async () => {
    await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'New currency' }));
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('dialog', { name: 'New currency' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Petalsx');
    await userEvent.click(screen.getByRole('button', { name: 'New currency' }));
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('dialog', { name: 'New currency' })).toBeTruthy();
  });

  it('shows LoadFailed with retry when currencies fail', async () => {
    const { server } = renderPluginUi(<Page />);
    await waitFor(() => {
      expect(server.calls('currency.currencies')).toHaveLength(1);
    });
    act(() => {
      server.fail('currency.currencies', 'internal', 'Boom');
    });
    expect(await screen.findByText("Couldn't load currencies.")).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(server.calls('currency.currencies')).toHaveLength(2);
    });
  });

  it('marks the default with a tag', async () => {
    await open();
    const petals = within(list()).getByRole('button', { name: /Petals/ });
    expect(within(petals).getByText('Default')).toBeTruthy();
    const seeds = within(list()).getByRole('button', { name: /Seeds/ });
    expect(within(seeds).queryByText('Default')).toBeNull();
  });

  it('mods see the note and no New currency without create rights', async () => {
    await open({ user: mod });
    expect(await screen.findByText("Mods can't edit currencies.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About editing currencies' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New currency' })).toBeNull();
  });

  it('deletes an archived currency after typing its name', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: /Old/ }));
    await fromMenu('Old', 'Delete...');
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Delete' });
    expect(confirm).toHaveProperty('disabled', true);
    await userEvent.type(within(dialog).getByRole('textbox'), 'Old');
    await userEvent.click(confirm);
    await waitFor(() => {
      expect(server.calls('currency.remove')).toHaveLength(1);
    });
    expect(server.calls('currency.remove')[0]?.input).toEqual({ id: 'c3' });
  });

  it('lists "All currencies" first and shows only the page-wide settings there', async () => {
    await open();
    const buttons = within(list()).getAllByRole('button');
    expect(buttons[0]?.textContent).toContain('All currencies');
    expect(screen.queryByRole('textbox', { name: 'Keep history' })).toBeNull();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    expect(screen.getByRole('textbox', { name: 'Keep history' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Default currency' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  });

  it('asks before leaving unsaved edits for All currencies', async () => {
    await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'x');
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    expect(await guard()).toBeTruthy();
  });

  it('asks before leaving unsaved page-wide settings', async () => {
    await open();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    const days = screen.getByRole('textbox', { name: 'Keep history' });
    await userEvent.clear(days);
    await userEvent.type(days, '30');
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    expect(await guard()).toBeTruthy();
  });

  it('hides "Mods may adjust balances" from mods without edit when creating', async () => {
    const { server } = await open({ user: mod, grants: { 'currency.createCurrencies': true } });
    await userEvent.click(await screen.findByRole('button', { name: 'New currency' }));
    const dialog = await screen.findByRole('dialog', { name: 'New currency' });
    expect(within(dialog).queryByRole('checkbox', { name: 'Mods may adjust balances' })).toBeNull();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Hearts');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'One' }), 'heart');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Many' }), 'hearts');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(server.calls('currency.create')).toHaveLength(1);
    });
    expect(server.calls('currency.create')[0]?.input).toMatchObject({
      name: 'Hearts',
      singular: 'heart',
      plural: 'hearts',
    });
  });

  it('an empty amount box says Enter a number and Save waits', async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Earn while watching' }));
    const amount = screen.getByRole('textbox', { name: 'Every viewer gets' });
    await userEvent.clear(amount);
    expect(amount).toHaveProperty('value', '');
    expect(screen.getAllByText('Enter a number').length).toBeGreaterThan(0);
    await userEvent.type(amount, '12a');
    expect(amount).toHaveProperty('value', '12a');
    const footer = screen.getByRole('button', { name: 'Save' }).closest('footer');
    expect(footer?.textContent).toContain('Enter a number');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    expect(server.calls('currency.update')).toHaveLength(0);
  });

  it('checkboxes, not switches', async () => {
    await open();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    for (const name of [
      'Viewers can gift it with !give',
      'Mods may adjust balances',
      'Earn while watching',
    ]) {
      expect(screen.getByRole('checkbox', { name })).toBeTruthy();
    }
  });

  it('One shows the prefix 1', async () => {
    await open();
    const one = screen.getByRole('textbox', { name: 'One' });
    expect(one.parentElement?.textContent).toContain('1');
    const many = screen.getByRole('textbox', { name: 'Many' });
    expect(many.parentElement?.textContent).toContain('5');
    expect(screen.getByLabelText('Group').getAttribute('placeholder')).toBe('No group');
  });

  it('Save stores and the footer goes clean', async () => {
    const { server } = await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'One' }), 'x');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('currency.update')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.update', { ok: true });
      server.emit('currency.changed', {});
    });
    await waitFor(() => {
      expect(server.calls('currency.currencies')).toHaveLength(2);
    });
    act(() => {
      server.answer('currency.currencies', [{ ...PETALS, singular: 'petalsx' }, SEEDS, OLD]);
    });
    await waitFor(() => {
      expect(screen.queryByText('Unsaved changes')).toBeNull();
    });
  });

  it('a trailing space is clean once the trimmed name is stored', async () => {
    await open();
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), ' ');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('a settings change elsewhere keeps the All currencies draft', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    const days = screen.getByRole('textbox', { name: 'Keep history' });
    await userEvent.clear(days);
    await userEvent.type(days, '30');
    act(() => {
      server.emit('currency.changed', {});
    });
    await waitFor(() => {
      expect(server.calls('currency.settings')).toHaveLength(2);
    });
    act(() => {
      server.answer('currency.settings', { ...SETTINGS, defaultCurrency: 'c2' });
    });
    // Let the new answer render before looking.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByRole('textbox', { name: 'Keep history' })).toHaveProperty('value', '30');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('a taken name shows by the Name field', async () => {
    const { server } = await open();
    const name = screen.getByRole('textbox', { name: 'Name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Seeds');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('currency.update')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.update', {
        ok: false,
        reason: 'custom',
        error: { code: 'currency-name-taken', name: 'Seeds' },
      });
    });
    expect(
      (await screen.findAllByText('There is a currency called Seeds already')).length,
    ).toBeGreaterThan(0);
    expect(name.getAttribute('aria-invalid')).toBe('true');
  });

  it('Make default calls updateSettings and toasts', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    await fromMenu('Seeds', 'Make default');
    await waitFor(() => {
      expect(server.calls('currency.updateSettings')).toHaveLength(1);
    });
    expect(server.calls('currency.updateSettings')[0]?.input).toEqual({ defaultCurrency: 'c2' });
    act(() => {
      server.answer('currency.updateSettings', { ok: true });
    });
    expect(await screen.findByText('Seeds is now the default')).toBeTruthy();
  });

  it('Archive is disabled on the default with its hint', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Petals actions' }));
    const archive = await screen.findByRole('menuitem', { name: /^Archive/ });
    expect(archive.getAttribute('aria-disabled')).toBe('true');
    expect(archive.textContent).toContain('Make another currency the default first');
    expect(screen.queryByRole('menuitem', { name: /^Make default/ })).toBeNull();
  });

  it('archive failure is shown', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    await fromMenu('Seeds', 'Archive');
    await waitFor(() => {
      expect(server.calls('currency.archive')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.archive', {
        ok: false,
        reason: 'custom',
        error: { code: 'currency-is-default', currency: 'c2' },
      });
    });
    expect(await screen.findByText('Archiving failed')).toBeTruthy();
  });

  it('archive success toasts', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    await fromMenu('Seeds', 'Archive');
    await waitFor(() => {
      expect(server.calls('currency.archive')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.archive', { ok: true });
    });
    expect(await screen.findByText('Archived Seeds')).toBeTruthy();
  });

  it('mod with transfer only sees Import... and Export', async () => {
    await open({ user: mod, grants: { 'currency.transfer': true } });
    expect(await menuItems('Petals')).toEqual(['Import...', 'Export']);
  });

  it('mods without rights get no menu', async () => {
    await open({ user: mod });
    expect(screen.queryByRole('button', { name: 'Petals actions' })).toBeNull();
  });

  it('menu order: Make default, Import..., Export, Archive', async () => {
    await open();
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    expect(await menuItems('Seeds')).toEqual(['Make default', 'Import...', 'Export', 'Archive']);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(list()).getByRole('button', { name: /Old/ }));
    const archived = await menuItems('Old');
    expect(archived.map((item) => item.replace('Restore it to import', ''))).toEqual([
      'Import...',
      'Export',
      'Restore',
      'Delete...',
    ]);
    expect(
      screen.getByText(
        'Archived: hidden from chat, pickers and earning. Balances and history stay.',
      ),
    ).toBeTruthy();
  });

  it('retention 5 says Use 7 to 3650 days and Save waits', async () => {
    await open();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    const days = screen.getByRole('textbox', { name: 'Keep history' });
    await userEvent.clear(days);
    await userEvent.type(days, '5');
    expect(screen.getAllByText('Use 7 to 3650 days').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('ignore list stores lowercase logins without @', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    const days = screen.getByRole('textbox', { name: 'Keep history' });
    await userEvent.clear(days);
    await userEvent.type(days, '30');
    const ignore = screen.getByRole('textbox', { name: 'Never earn while watching' });
    await userEvent.type(ignore, '@MooBot{Enter}nightbot{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('currency.updateSettings')).toHaveLength(1);
    });
    expect(server.calls('currency.updateSettings')[0]?.input).toEqual({
      retentionDays: 30,
      ignoreNames: ['nightbot', 'moobot'],
    });
  });

  it('Discard restores the stored settings', async () => {
    await open();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    const days = screen.getByRole('textbox', { name: 'Keep history' });
    await userEvent.clear(days);
    await userEvent.type(days, '30');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('textbox', { name: 'Keep history' })).toHaveProperty('value', '365');
  });

  it('Enter creates once', async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'New currency' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New currency' }));
    await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'Hearts');
    await userEvent.type(dialog.getByRole('textbox', { name: 'One' }), 'heart');
    await userEvent.type(dialog.getByRole('textbox', { name: 'Many' }), 'hearts{Enter}{Enter}');
    await waitFor(() => {
      expect(server.calls('currency.create')).toHaveLength(1);
    });
  });

  it('Enter in Group or on a checkbox does not create', async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'New currency' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New currency' }));
    await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'Hearts');
    await userEvent.type(dialog.getByRole('textbox', { name: 'One' }), 'heart');
    await userEvent.type(dialog.getByRole('textbox', { name: 'Many' }), 'hearts');
    await userEvent.type(dialog.getByRole('combobox', { name: 'Group' }), 'Fun{Enter}');
    dialog.getByRole('checkbox', { name: 'Earn while watching' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(server.calls('currency.create')).toHaveLength(0);
  });

  it('the dialog focuses Name', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'New currency' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New currency' }));
    expect(document.activeElement).toBe(dialog.getByRole('textbox', { name: 'Name' }));
  });

  it('a taken name shows by the field and the dialog stays', async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'New currency' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New currency' }));
    await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'Seeds');
    await userEvent.type(dialog.getByRole('textbox', { name: 'One' }), 'seed');
    await userEvent.type(dialog.getByRole('textbox', { name: 'Many' }), 'seeds{Enter}');
    await waitFor(() => {
      expect(server.calls('currency.create')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.create', {
        ok: false,
        reason: 'custom',
        error: { code: 'currency-name-taken', name: 'Seeds' },
      });
    });
    expect(await dialog.findByText('There is a currency called Seeds already')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'New currency' })).toBeTruthy();
  });

  it('an empty dialog says what to enter and sends nothing', async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'New currency' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New currency' }));
    expect(dialog.queryByText('Enter a name')).toBeNull();
    await userEvent.click(dialog.getByRole('button', { name: 'Create' }));
    expect(dialog.getByText('Enter a name')).toBeTruthy();
    expect(server.calls('currency.create')).toHaveLength(0);
  });
});

describe('Currencies page tabs', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('the panel definition passes checkPanelDefinition with its tabs and redirect', () => {
    const checked = checkPanelDefinition(panel, 'currency');
    expect(checked.pages.map((page) => page.path)).toEqual(['currencies']);
    expect(checked.pages[0]?.tabs?.map((tab) => tab.path)).toEqual(['balances', 'setup']);
    expect(checked.redirects).toEqual({ balances: 'currencies/balances' });
  });

  it('setup with new=1 opens the New currency dialog once and removes the parameter', async () => {
    window.history.replaceState(null, '', '/p/currency/currencies/setup?new=1');
    await open();
    expect(await screen.findByRole('dialog', { name: 'New currency' })).toBeTruthy();
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/p/currency/currencies/setup');
  });
});
