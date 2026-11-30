// @vitest-environment happy-dom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { PanelUser } from '@petalbot/sdk';
import { renderPluginUi } from '@petalbot/testing/ui';
import panel from '../src/panel.tsx';

const Page = panel.pages.find((page) => page.path === 'currencies')?.component ?? (() => null);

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
/** The shared leave dialog (it offers Save too while the changes can be saved). */
const guard = async () =>
  await screen.findByRole('dialog', { name: /^(Save your changes|Discard unsaved changes)\?$/ });

describe('Currency settings page', () => {
  it('declares Balances and Currencies in the Viewers group', () => {
    expect(panel.pages.map(({ path, title, group }) => ({ path, title, group }))).toEqual([
      { path: 'balances', title: 'Balances', group: 'viewers' },
      { path: 'currencies', title: 'Currencies', group: 'viewers' },
    ]);
  });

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
    expect(screen.getByText("Mods can't edit currencies.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About editing currencies' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New currency' })).toBeNull();
  });

  it('offers no "None" default while currencies exist', async () => {
    await open();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    const options = within(screen.getByRole('combobox', { name: 'Default currency' }))
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual(['Petals', 'Seeds']);
  });

  it('saves the page-wide settings', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    const days = screen.getByRole('spinbutton', { name: 'Keep history (days)' });
    await userEvent.clear(days);
    await userEvent.type(days, '30');
    const ignore = screen.getByRole('textbox', { name: 'Never earn while watching' });
    await userEvent.type(ignore, '{Enter}Moobot');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => {
      expect(server.calls('currency.updateSettings')).toHaveLength(1);
    });
    expect(server.calls('currency.updateSettings')[0]?.input).toEqual({
      defaultCurrency: 'c1',
      retentionDays: 30,
      ignoreNames: ['nightbot', 'moobot'],
    });
  });

  it('deletes an archived currency after typing its name', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: /Old/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete...' }));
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
    expect(screen.queryByRole('combobox', { name: 'Default currency' })).toBeNull();
    await userEvent.click(within(list()).getByRole('button', { name: 'All currencies' }));
    expect(screen.getByRole('combobox', { name: 'Default currency' })).toBeTruthy();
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
    const days = screen.getByRole('spinbutton', { name: 'Keep history (days)' });
    await userEvent.clear(days);
    await userEvent.type(days, '30');
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    expect(await guard()).toBeTruthy();
  });

  it('shows what One and Many are for', async () => {
    await open();
    expect(screen.getByText('"1 petals"')).toBeTruthy();
    expect(screen.getByText('"5 petalss"')).toBeTruthy();
    expect(screen.getByText('Pick or type a new one')).toBeTruthy();
  });

  it('says earning pays only while live', async () => {
    await open();
    await userEvent.click(screen.getByRole('switch', { name: 'Earn while watching' }));
    expect(screen.getByText(/^Only while live\./)).toBeTruthy();
  });

  it('explains Archive and confirms it with a toast', async () => {
    const { server } = await open();
    await userEvent.click(within(list()).getByRole('button', { name: /Seeds/ }));
    const archive = screen.getByRole('button', { name: 'Archive' });
    expect(archive.getAttribute('title')).toBe(
      'Hide it from chat and pickers; archived currencies can be restored or deleted.',
    );
    await userEvent.click(archive);
    await waitFor(() => {
      expect(server.calls('currency.archive')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.archive', { ok: true });
    });
    expect(await screen.findByText('Archived Seeds')).toBeTruthy();
  });

  it("can't archive the default currency", async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Archive' })).toHaveProperty('disabled', true);
  });

  it('hides "Mods may adjust balances" from mods without edit when creating', async () => {
    const { server } = await open({ user: mod, grants: { 'currency.createCurrencies': true } });
    await userEvent.click(await screen.findByRole('button', { name: 'New currency' }));
    const dialog = await screen.findByRole('dialog', { name: 'New currency' });
    expect(within(dialog).queryByRole('switch', { name: 'Mods may adjust balances' })).toBeNull();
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

  it('offers import and export only with Import and export', async () => {
    await open({ user: mod });
    expect(screen.queryByRole('button', { name: 'Import...' })).toBeNull();
  });
});
