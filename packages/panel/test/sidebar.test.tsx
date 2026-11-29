import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineContract } from '@petalbot/sdk';
import { definePanel } from '@petalbot/ui-sdk';
import { pluginInfo, renderApp } from './harness.tsx';

const queue = definePanel(defineContract({ id: 'queue', version: '1.0.0' }), {
  pages: [
    {
      path: 'list',
      title: 'Queue',
      group: 'chat',
      minRole: 'mod',
      component: () => <p>queue page</p>,
    },
  ],
});

const preferences = (more: Record<string, unknown> = {}) => ({
  darkScheme: 'rose',
  lightScheme: 'light',
  mode: 'system',
  density: 'comfortable',
  activePreset: null,
  pinned: [],
  openGroups: ['pinned'],
  ...more,
});

const mainNav = () => screen.findByRole('navigation', { name: 'Main' });
const header = async (name: string) =>
  within(await mainNav()).findByRole('button', { name: new RegExp(`^${name}`) });
const savedPreferences = (requests: readonly { method: string; path: string; body?: unknown }[]) =>
  requests.filter(
    (request) => request.method === 'PATCH' && request.path === '/api/me/preferences',
  );

/** Makes `(max-width: 720px)` match, as on a phone. */
function narrowScreen() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query === '(max-width: 720px)',
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sidebar', () => {
  it("shows core groups closed with the current page's group open", async () => {
    await renderApp({ path: '/p/queue/list', plugins: [pluginInfo('queue')], panels: { queue } });
    const chat = await header('Chat');
    expect(chat.getAttribute('aria-expanded')).toBe('true');
    expect((await header('Automation')).getAttribute('aria-expanded')).toBe('false');
    const nav = await mainNav();
    expect(within(nav).getByRole('link', { name: 'Queue' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(nav).queryByRole('link', { name: 'Flows' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toBeTruthy();
    expect(nav.textContent).not.toContain('Dev');
  });

  it('toggles a group and saves it', async () => {
    const app = await renderApp({ path: '/' });
    await userEvent.click(await header('Automation'));
    await waitFor(() => {
      expect(savedPreferences(app.requests)).toHaveLength(1);
    });
    // Only the changed field travels, so another open panel keeps its own changes.
    expect(savedPreferences(app.requests)[0]?.body).toEqual({
      openGroups: ['pinned', 'automation'],
    });
    expect((await header('Automation')).getAttribute('aria-expanded')).toBe('true');
    expect(within(await mainNav()).getByRole('link', { name: 'Flows' })).toBeTruthy();
    await userEvent.click(await header('Automation'));
    await waitFor(() => {
      expect(savedPreferences(app.requests)).toHaveLength(2);
    });
    expect(savedPreferences(app.requests)[1]).toMatchObject({ body: { openGroups: ['pinned'] } });
  });

  it('does not save when the current page opens its group', async () => {
    const app = await renderApp({ path: '/flows' });
    expect((await header('Automation')).getAttribute('aria-expanded')).toBe('true');
    await screen.findByRole('heading', { name: 'Flows', level: 1 });
    expect(savedPreferences(app.requests)).toHaveLength(0);
    await userEvent.click(within(await mainNav()).getByRole('link', { name: 'Dashboard' }));
    await waitFor(async () => {
      expect((await header('Automation')).getAttribute('aria-expanded')).toBe('false');
    });
    expect(savedPreferences(app.requests)).toHaveLength(0);
  });

  it("collapses the current page's group without saving", async () => {
    const app = await renderApp({ path: '/flows' });
    await screen.findByRole('heading', { name: 'Flows', level: 1 });
    await userEvent.click(await header('Automation'));
    expect((await header('Automation')).getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(await header('Automation'));
    expect((await header('Automation')).getAttribute('aria-expanded')).toBe('true');
    expect(savedPreferences(app.requests)).toHaveLength(0);
  });

  it('closes a stored-open group on the current page at once and saves it', async () => {
    const app = await renderApp({
      path: '/flows',
      routes: {
        'GET /api/me/preferences': () => preferences({ openGroups: ['pinned', 'automation'] }),
      },
    });
    await screen.findByRole('heading', { name: 'Flows', level: 1 });
    await userEvent.click(await header('Automation'));
    expect((await header('Automation')).getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => {
      expect(savedPreferences(app.requests).at(-1)).toMatchObject({
        body: { openGroups: ['pinned'] },
      });
    });
  });

  it('opens a closed Pinned section on the pinned page itself and saves it', async () => {
    const app = await renderApp({
      path: '/flows',
      routes: {
        'GET /api/me/preferences': () => preferences({ pinned: ['/flows'], openGroups: [] }),
      },
    });
    await screen.findByRole('heading', { name: 'Flows', level: 1 });
    await userEvent.click(await header('Pinned'));
    await waitFor(() => {
      expect(savedPreferences(app.requests).at(-1)).toMatchObject({
        body: { openGroups: ['pinned'] },
      });
    });
  });

  it('filters and clears', async () => {
    await renderApp({ path: '/' });
    const nav = await mainNav();
    const filter = within(nav).getByRole('textbox', { name: 'Filter pages' });
    expect(filter.getAttribute('placeholder')).toBe('Filter');
    await userEvent.type(filter, 'perm');
    const link = within(nav).getByRole('link', { name: 'Permissions' });
    expect(link.querySelector('mark')?.textContent).toBe('Perm');
    // One flex item: the link's gap must not split the label around the mark.
    expect(link.childNodes).toHaveLength(1);
    expect(
      within(nav)
        .getAllByRole('link')
        .map((entry) => entry.textContent),
    ).toEqual(['Permissions']);
    expect(within(nav).queryByRole('button', { name: /^Automation/ })).toBeNull();
    await userEvent.type(filter, 'zzz');
    expect(within(nav).getByText('No matches')).toBeTruthy();
    await userEvent.click(within(nav).getByRole('button', { name: 'Clear filter' }));
    expect((filter as HTMLInputElement).value).toBe('');
    await userEvent.type(filter, 'flo');
    await userEvent.keyboard('{Escape}');
    expect((filter as HTMLInputElement).value).toBe('');
    for (const name of ['Stream', 'Automation', 'System']) {
      expect(await header(name)).toBeTruthy();
    }
    expect(within(nav).queryByText('No matches')).toBeNull();
  });

  it('shows pinned pages first', async () => {
    await renderApp({
      path: '/',
      routes: { 'GET /api/me/preferences': () => preferences({ pinned: ['/flows'] }) },
    });
    const pinned = await header('Pinned');
    expect(pinned.getAttribute('aria-expanded')).toBe('true');
    const list = document.getElementById(pinned.getAttribute('aria-controls') ?? '');
    expect(list && within(list).getByRole('link', { name: 'Flows' })).toBeTruthy();
  });
});

describe('drawer', () => {
  it('a closed drawer is inert on phones', async () => {
    narrowScreen();
    await renderApp({ path: '/' });
    const nav = await mainNav();
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(nav.id).toBe('sidebar');
    expect(nav.hasAttribute('inert')).toBe(true);
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(menu.getAttribute('aria-controls')).toBe('sidebar');
    await userEvent.click(menu);
    expect(nav.hasAttribute('inert')).toBe(false);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
  });

  it('is never inert on wide screens', async () => {
    await renderApp({ path: '/' });
    expect((await mainNav()).hasAttribute('inert')).toBe(false);
  });

  it('Escape closes the drawer and returns focus to Menu', async () => {
    narrowScreen();
    await renderApp({ path: '/' });
    const nav = await mainNav();
    const menu = screen.getByRole('button', { name: 'Menu' });
    await userEvent.click(menu);
    within(nav).getByRole('textbox', { name: 'Filter pages' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(nav.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(menu);
  });

  it('the backdrop closes the drawer and returns focus to Menu', async () => {
    narrowScreen();
    await renderApp({ path: '/' });
    const menu = screen.getByRole('button', { name: 'Menu' });
    await userEvent.click(menu);
    await userEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menu);
  });
});
