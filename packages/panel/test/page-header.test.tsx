import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { defineContract } from '@petalbot/sdk';
import { PageActions, definePanel } from '@petalbot/ui-sdk';
import { modUser, pluginInfo, renderApp } from './harness.tsx';

const queue = definePanel(defineContract({ id: 'queue', version: '1.0.0' }), {
  pages: [
    {
      path: 'list',
      title: 'Queue',
      group: 'chat',
      minRole: 'mod',
      component: () => (
        <>
          <p>queue page</p>
          <PageActions>
            <button type="button">New thing</button>
          </PageActions>
        </>
      ),
    },
  ],
});

const saved = (requests: readonly { method: string; path: string; body: unknown }[]) =>
  requests.filter(
    (request) => request.method === 'PATCH' && request.path === '/api/me/preferences',
  );

describe('page header', () => {
  it('keeps the star on a selected overlay instance', async () => {
    await renderApp({
      path: '/admin/overlays/i1',
      routes: { 'GET /api/admin/overlays': () => ({ overlays: [], instances: [] }) },
    });
    expect(await screen.findByRole('button', { name: 'Pin Overlays' })).toBeTruthy();
  });

  it('pins and unpins the page', async () => {
    const app = await renderApp({ path: '/flows' });
    const pin = await screen.findByRole('button', { name: 'Pin Flows' });
    expect(pin.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(pin);
    await waitFor(() => {
      expect(saved(app.requests)).toHaveLength(1);
    });
    expect(saved(app.requests)[0]?.body).toMatchObject({ pinned: ['/flows'] });
    const unpin = await screen.findByRole('button', { name: 'Unpin Flows' });
    expect(unpin.getAttribute('aria-pressed')).toBe('true');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(await within(nav).findByRole('button', { name: /^Pinned/ })).toBeTruthy();
    await userEvent.click(unpin);
    await waitFor(() => {
      expect(saved(app.requests)).toHaveLength(2);
    });
    expect(saved(app.requests)[1]?.body).toMatchObject({ pinned: [] });
  });

  it('shows the filled star while the page is pinned', async () => {
    await renderApp({ path: '/flows' });
    const pin = await screen.findByRole('button', { name: 'Pin Flows' });
    expect(pin.querySelector('[data-icon="Star"]')).not.toBeNull();
    await userEvent.click(pin);
    const unpin = await screen.findByRole('button', { name: 'Unpin Flows' });
    expect(unpin.querySelector('[data-icon="StarFilled"]')).not.toBeNull();
  });

  it('shows the gear to owners of plugins with settings', async () => {
    await renderApp({ path: '/p/queue/list', plugins: [pluginInfo('queue')], panels: { queue } });
    await screen.findByText('queue page');
    const heading = screen.getByRole('heading', { name: 'Queue', level: 1 });
    const element = heading.closest('header');
    if (!element) throw new Error('The title is not in a header');
    const header = within(element);
    expect(header.getByRole('link', { name: 'Queue settings' }).getAttribute('href')).toBe(
      '/settings/queue',
    );
    expect(header.getByRole('button', { name: 'Pin Queue' })).toBeTruthy();
  });

  it('shows no gear for plugins without settings', async () => {
    await renderApp({
      path: '/p/queue/list',
      plugins: [pluginInfo('queue', { hasSettings: false })],
      panels: { queue },
    });
    await screen.findByText('queue page');
    expect(screen.queryByRole('link', { name: 'Queue settings' })).toBeNull();
  });

  it('the header has no settings gear for an accounts plugin', async () => {
    await renderApp({
      path: '/p/queue/list',
      plugins: [pluginInfo('queue', { hasSettings: true, accounts: true })],
      panels: { queue },
    });
    await screen.findByText('queue page');
    expect(screen.queryByRole('link', { name: 'Queue settings' })).toBeNull();
  });

  it('not to mods', async () => {
    await renderApp({
      path: '/p/queue/list',
      user: modUser,
      plugins: [pluginInfo('queue')],
      panels: { queue },
    });
    await screen.findByText('queue page');
    expect(screen.queryByRole('link', { name: 'Queue settings' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Pin Queue' })).toBeTruthy();
  });

  it("puts the plugin's actions in the header", async () => {
    await renderApp({ path: '/p/queue/list', plugins: [pluginInfo('queue')], panels: { queue } });
    const button = await screen.findByRole('button', { name: 'New thing' });
    const header = screen.getByRole('heading', { name: 'Queue', level: 1 }).closest('header');
    expect(header?.contains(button)).toBe(true);
  });

  it('gives the dashboard no star', async () => {
    await renderApp({ path: '/variables' });
    expect(await screen.findByRole('button', { name: 'Pin Variables' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pin Dashboard/ })).toBeNull();
  });
});
