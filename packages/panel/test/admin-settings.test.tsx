import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { modUser, renderApp } from './harness.tsx';

describe('Admin > Settings', () => {
  it('changes the time zone', async () => {
    let timeZone = 'UTC';
    const harness = await renderApp({
      path: '/admin/settings',
      routes: {
        'GET /api/admin/settings': () => ({ timeZone }),
        'PUT /api/admin/settings': ({ body }) => {
          timeZone = (body as { timeZone: string }).timeZone;
          return { timeZone };
        },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeTruthy();
    const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Time zone' });
    await waitFor(() => {
      expect(select.value).toBe('UTC');
    });
    expect(screen.getByText('Used to read and show times in flows and commands.')).toBeTruthy();
    await userEvent.selectOptions(select, 'Europe/Berlin');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(harness.requests.find((r) => r.method === 'PUT')?.body).toEqual({
        timeZone: 'Europe/Berlin',
      });
    });
    expect((await screen.findAllByText('Settings saved')).length).toBeGreaterThan(0);
  });

  it('lists the stored zone even when the browser does not know it', async () => {
    await renderApp({
      path: '/admin/settings',
      routes: { 'GET /api/admin/settings': () => ({ timeZone: 'Somewhere/Unlisted' }) },
    });
    const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Time zone' });
    expect(select.value).toBe('Somewhere/Unlisted');
  });

  it('is for owners only', async () => {
    await renderApp({ path: '/', user: modUser });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('link', { name: 'Settings' })).toBeNull();
  });

  it('is linked from the System group', async () => {
    await renderApp({
      path: '/',
      routes: { 'GET /api/admin/settings': () => ({ timeZone: 'UTC' }) },
    });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    await userEvent.click(within(nav).getByRole('button', { name: /^System/ }));
    expect(within(nav).getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe(
      '/settings',
    );
  });
});
