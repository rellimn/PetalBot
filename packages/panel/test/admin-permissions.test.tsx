import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, modUser, pluginInfo, renderApp } from './harness.tsx';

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
  it('groups the permissions by group, else by plugin', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: 'Flows and variables' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Stream themes' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Twitch' })).toBeTruthy();
    expect(
      screen
        .getByRole<HTMLButtonElement>('switch', { name: 'Mods may: Edit variables' })
        .getAttribute('aria-checked'),
    ).toBe('false');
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

  it('a switch change sends PUT and a failure toasts and shows the stored value again', async () => {
    const list = permissions();
    await renderApp({
      path: '/admin/permissions',
      routes: {
        'GET /api/permissions': () => ({ permissions: list }),
        'PUT /api/permissions/core.editFlows': () => apiError(500, 'internal', 'boom'),
      },
    });
    const toggle = await screen.findByRole('switch', { name: 'Mods may: Edit flows' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(toggle);
    expect(await screen.findByText('Permission not changed')).toBeTruthy();
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('true');
    });
  });

  it('a failed load shows LoadFailed and Retry refetches', async () => {
    let fail = true;
    await renderApp({
      path: '/admin/permissions',
      routes: {
        'GET /api/permissions': () =>
          fail ? apiError(500, 'internal', 'boom') : { permissions: permissions() },
      },
    });
    expect(await screen.findByText("Couldn't load the permissions.")).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('switch', { name: 'Mods may: Edit flows' })).toBeTruthy();
  });

  it('a mod sees disabled switches', async () => {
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
    expect(await screen.findByRole('heading', { name: 'Quotes' })).toBeTruthy();
  });
});
