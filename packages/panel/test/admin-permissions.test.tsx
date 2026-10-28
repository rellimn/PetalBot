import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { modUser, pluginInfo, renderApp } from './harness.tsx';

const entry = (
  name: string,
  label: string,
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> => {
  const [plugin = '', key = ''] = name.split('.');
  return {
    name,
    plugin,
    key,
    label,
    description: `${label} things.`,
    dangerous: false,
    group: null,
    mods: true,
    ...overrides,
  };
};

const permissions = () => [
  entry('core.editFlows', 'Edit flows', { group: 'Flows and variables' }),
  entry('core.editVariables', 'Edit variables', { group: 'Flows and variables', mods: false }),
  entry('core.editThemes', 'Edit themes', { group: 'Stream themes' }),
  entry('twitch.connectAccounts', 'Connect accounts', {
    dangerous: true,
    mods: false,
    description: 'Replaces the current account.',
  }),
];

async function open(user = undefined as typeof modUser | undefined) {
  const list = permissions();
  const harness = await renderApp({
    path: '/admin/permissions',
    ...(user ? { user } : {}),
    routes: {
      'GET /api/permissions': () => ({ permissions: list }),
      'PUT /api/permissions/core.editFlows': ({ body }) => {
        const changed = { ...list[0], ...(body as object) };
        list[0] = changed;
        return changed;
      },
    },
  });
  await screen.findByRole('heading', { name: 'Permissions', level: 1 });
  return harness;
}

describe('Admin > Permissions', () => {
  it('shows one card per plugin or group, dangerous ones marked', async () => {
    await open();
    expect(
      screen.getByText(
        'What mods may do, in the panel and in chat. Owners can always do everything.',
      ),
    ).toBeTruthy();
    const flows = await screen.findByRole('region', { name: 'Flows and variables' });
    expect(within(flows).getByRole('switch', { name: 'Mods may: Edit flows' })).toBeTruthy();
    expect(
      within(flows)
        .getByRole<HTMLButtonElement>('switch', { name: 'Mods may: Edit variables' })
        .getAttribute('aria-checked'),
    ).toBe('false');
    expect(screen.getByRole('region', { name: 'Stream themes' })).toBeTruthy();
    const twitch = screen.getByRole('region', { name: 'Twitch' });
    expect(within(twitch).getByText('Dangerous')).toBeTruthy();
    expect(within(twitch).getByText('Replaces the current account.')).toBeTruthy();
  });

  it('lets owners change a permission', async () => {
    const harness = await open();
    await userEvent.click(await screen.findByRole('switch', { name: 'Mods may: Edit flows' }));
    await waitFor(() => {
      expect(harness.requests).toContainEqual({
        method: 'PUT',
        path: '/api/permissions/core.editFlows',
        body: { mods: false },
      });
    });
  });

  it('shows mods what they may do without letting them change it', async () => {
    await open(modUser);
    const toggle = await screen.findByRole<HTMLButtonElement>('switch', {
      name: 'Mods may: Edit flows',
    });
    expect(toggle.disabled).toBe(true);
  });

  it('follows changes made elsewhere and plugins that start', async () => {
    const list = permissions();
    const harness = await renderApp({
      path: '/admin/permissions',
      user: modUser,
      plugins: [pluginInfo('twitch')],
      permissions: { 'core.editFlows': true },
      routes: { 'GET /api/permissions': () => ({ permissions: list }) },
    });
    const toggle = await screen.findByRole('switch', { name: 'Mods may: Edit flows' });
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('true');
    });
    harness.setPermissions({ 'core.editFlows': false });
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    });
    list.push(entry('quotes.editQuotes', 'Edit quotes'));
    harness.setPlugin(pluginInfo('quotes'));
    expect(await screen.findByRole('region', { name: 'Quotes' })).toBeTruthy();
  });
});
