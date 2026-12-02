import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { defineContract } from '@petalbot/sdk';
import { definePanel, Surface } from '@petalbot/ui-sdk';
import { apiError, modUser, pluginInfo, renderApp } from './harness.tsx';

const quotes = defineContract({ id: 'quotes', version: '1.0.0' });

let shouldCrash = true;
function Crashy() {
  if (shouldCrash) throw new Error('quote parser exploded');
  return <p>recovered</p>;
}

const panel = definePanel(quotes, {
  pages: [
    { path: 'list', title: 'Quotes', minRole: 'mod', component: () => <p>quote list</p> },
    { path: 'admin', title: 'Quote admin', component: () => <p>owner things</p> },
    { path: 'crash', title: 'Crash', component: Crashy },
  ],
});

describe('plugin pages', () => {
  it('renders a running plugin page from its bundle', async () => {
    await renderApp({
      path: '/p/quotes/list',
      plugins: [pluginInfo('quotes')],
      panels: { quotes: panel },
    });
    expect(await screen.findByText('quote list')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Quotes' })).toBeTruthy();
  });

  it('shows "not running" with Enable for owners and returns automatically', async () => {
    const harness = await renderApp({
      path: '/p/quotes/list',
      plugins: [pluginInfo('quotes')],
      panels: { quotes: panel },
      routes: { 'POST /api/plugins/quotes/enable': () => pluginInfo('quotes') },
    });
    await screen.findByText('quote list');
    harness.setPlugin(
      pluginInfo('quotes', { state: 'disabled', enabled: false, panel: undefined }),
    );
    expect(await screen.findByText('Quotes is not running')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Enable' }));
    expect(harness.requests.at(-1)).toMatchObject({
      method: 'POST',
      path: '/api/plugins/quotes/enable',
    });
    harness.setPlugin(pluginInfo('quotes'));
    expect(await screen.findByText('quote list')).toBeTruthy();
  });

  it('keeps the header with its star while the plugin is stopped, so a pin can be removed', async () => {
    const harness = await renderApp({
      path: '/p/quotes/list',
      plugins: [pluginInfo('quotes')],
      panels: { quotes: panel },
      routes: {
        'GET /api/me/preferences': () => ({
          darkScheme: 'rose',
          lightScheme: 'light',
          mode: 'system',
          density: 'comfortable',
          activePreset: null,
          pinned: ['/p/quotes/list'],
          openGroups: ['pinned'],
        }),
      },
    });
    await screen.findByText('quote list');
    harness.setPlugin(
      pluginInfo('quotes', { state: 'disabled', enabled: false, panel: undefined }),
    );
    expect(await screen.findByText('Quotes is not running')).toBeTruthy();
    // The page title is still known from the bundle loaded earlier.
    expect(screen.getByRole('heading', { name: 'Quotes', level: 1 })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Unpin Quotes' }));
    await waitFor(() => {
      expect(harness.requests.at(-1)).toMatchObject({
        method: 'PATCH',
        path: '/api/me/preferences',
        body: { pinned: [] },
      });
    });
  });

  it('offers no pin while the page is unknown (stopped since boot), but still unpins a pinned one', async () => {
    const stopped = pluginInfo('quotes', { state: 'disabled', enabled: false, panel: undefined });
    await renderApp({ path: '/p/quotes/old-path', plugins: [stopped] });
    expect(await screen.findByText('Quotes is not running')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pin / })).toBeNull();
    await renderApp({
      path: '/p/quotes/list',
      plugins: [stopped],
      routes: {
        'GET /api/me/preferences': () => ({
          darkScheme: 'rose',
          lightScheme: 'light',
          mode: 'system',
          density: 'comfortable',
          activePreset: null,
          pinned: ['/p/quotes/list'],
          openGroups: ['pinned'],
        }),
      },
    });
    expect(await screen.findByRole('button', { name: 'Unpin Quotes' })).toBeTruthy();
  });

  it('asks before enabling the plugins it needs', async () => {
    const harness = await renderApp({
      path: '/p/quotes/list',
      plugins: [pluginInfo('quotes', { state: 'disabled', enabled: false, panel: undefined })],
      routes: {
        'POST /api/plugins/quotes/enable': ({ body }) =>
          (body as { withDependencies?: boolean }).withDependencies === true
            ? pluginInfo('quotes')
            : apiError(409, 'confirmation_required', 'Enabling "quotes" also enables: chat', {
                plugins: ['chat'],
              }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    const dialog = await screen.findByRole('dialog', { name: 'Enable Quotes?' });
    expect(dialog.textContent).toContain('chat');
    await userEvent.click(screen.getByRole('button', { name: 'Enable all 2' }));
    await waitFor(() => {
      expect(harness.requests.at(-1)).toMatchObject({ body: { withDependencies: true } });
    });
  });

  it('keeps owner-only pages and the Enable button from mods', async () => {
    const harness = await renderApp({
      path: '/p/quotes/admin',
      user: modUser,
      plugins: [pluginInfo('quotes')],
      panels: { quotes: panel },
    });
    expect(await screen.findByText('This page is for owners.')).toBeTruthy();
    harness.setPlugin(
      pluginInfo('quotes', { state: 'disabled', enabled: false, panel: undefined }),
    );
    expect(await screen.findByText('Quotes is not running')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enable' })).toBeNull();
  });

  it('contains a crashing page in an error card with Reload', async () => {
    shouldCrash = true;
    await renderApp({
      path: '/p/quotes/crash',
      plugins: [pluginInfo('quotes')],
      panels: { quotes: panel },
    });
    expect(await screen.findByText(/quote parser exploded/)).toBeTruthy();
    shouldCrash = false;
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(await screen.findByText('recovered')).toBeTruthy();
  });

  it('reports bundles that cannot be loaded', async () => {
    await renderApp({
      path: '/p/quotes/list',
      plugins: [pluginInfo('quotes')],
      panels: { quotes: () => Promise.reject(new Error('bundle 404')) },
    });
    expect(await screen.findByText(/bundle 404/)).toBeTruthy();
  });

  it('/p/<plugin> without a page opens the first page', async () => {
    const harness = await renderApp({
      path: '/p/quotes',
      plugins: [pluginInfo('quotes')],
      panels: { quotes: panel },
    });
    expect(await screen.findByText('quote list')).toBeTruthy();
    expect(harness.history.location.pathname).toBe('/p/quotes/list');
  });

  it('a mod opening /p/<plugin> lands on the first page a mod may open', async () => {
    const ownerFirst = definePanel(quotes, {
      pages: [
        { path: 'admin', title: 'Quote admin', component: () => <p>owner things</p> },
        { path: 'list', title: 'Quotes', minRole: 'mod', component: () => <p>quote list</p> },
      ],
    });
    const harness = await renderApp({
      path: '/p/quotes/',
      user: modUser,
      plugins: [pluginInfo('quotes')],
      panels: { quotes: ownerFirst },
    });
    expect(await screen.findByText('quote list')).toBeTruthy();
    expect(harness.history.location.pathname).toBe('/p/quotes/list');
  });

  it('a mod opening /p/<plugin> with only owner pages is not allowed, not "page not found"', async () => {
    const ownerOnly = definePanel(quotes, {
      pages: [{ path: 'admin', title: 'Quote admin', component: () => <p>owner things</p> }],
    });
    await renderApp({
      path: '/p/quotes',
      user: modUser,
      plugins: [pluginInfo('quotes')],
      panels: { quotes: ownerOnly },
    });
    expect(await screen.findByText('This page is for owners.')).toBeTruthy();
    expect(screen.queryByText(/has no page/)).toBeNull();
  });

  it('/p/<plugin> of a plugin without pages says it has none', async () => {
    const widgetsOnly = definePanel(quotes, { pages: [] });
    await renderApp({
      path: '/p/quotes',
      plugins: [pluginInfo('quotes', { name: 'Quote book' })],
      panels: { quotes: widgetsOnly },
    });
    expect(await screen.findByText('Quote book has no panel pages.')).toBeTruthy();
  });

  it('an unknown page names the plugin by its display name', async () => {
    await renderApp({
      path: '/p/quotes/nope',
      plugins: [pluginInfo('quotes', { name: 'Quote book' })],
      panels: { quotes: panel },
    });
    expect(await screen.findByText('Quote book has no page "nope".')).toBeTruthy();
  });

  it('answers unknown plugins and pages', async () => {
    await renderApp({
      path: '/p/nope/x',
      plugins: [pluginInfo('quotes')],
      panels: { quotes: panel },
    });
    expect(await screen.findByText('Unknown plugin')).toBeTruthy();
  });

  it('shows a spinner, not Unknown plugin, while plugins load', async () => {
    let release: () => void = () => undefined;
    const loaded = new Promise<void>((resolve) => {
      release = resolve;
    });
    await renderApp({
      path: '/p/quotes/list',
      panels: { quotes: panel },
      routes: {
        'GET /api/plugins': async () => {
          await loaded;
          return { plugins: [pluginInfo('quotes')], problems: [] };
        },
      },
    });
    expect(await screen.findByRole('status', { name: 'Loading plugins' })).toBeTruthy();
    expect(screen.queryByText('Unknown plugin')).toBeNull();
    release();
    expect(await screen.findByText('quote list')).toBeTruthy();
  });

  it('a failed plugin list shows LoadFailed with Retry instead of a spinner forever', async () => {
    let fail = true;
    await renderApp({
      path: '/p/quotes/list',
      panels: { quotes: panel },
      routes: {
        'GET /api/plugins': () => {
          return fail
            ? apiError(500, 'internal', 'boom')
            : { plugins: [pluginInfo('quotes')], problems: [] };
        },
      },
    });
    expect(await screen.findByText("Couldn't load the plugins.")).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Loading plugins' })).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('quote list')).toBeTruthy();
  });
});

const money = defineContract({ id: 'money', version: '1.0.0' });
function DirtyFirst() {
  return (
    <Surface
      title="First"
      save={{
        dirty: true,
        onSave: () => Promise.resolve(true),
        onDiscard: () => undefined,
      }}
    >
      <p>first tab</p>
    </Surface>
  );
}
const tabbed = definePanel(money, {
  pages: [
    {
      path: 'page',
      title: 'Money',
      minRole: 'mod',
      tabs: [
        { path: 'first', title: 'First', component: DirtyFirst },
        { path: 'second', title: 'Second', component: () => <p>second tab</p> },
      ],
    },
  ],
  redirects: { old: 'page/second', gone: '/admin/logs' },
});

describe('plugin page tabs and redirects', () => {
  const app = (path: string) =>
    renderApp({ path, plugins: [pluginInfo('money')], panels: { money: tabbed } });

  it('the bare page URL shows the first tab', async () => {
    const harness = await app('/p/money/page');
    expect(await screen.findByText('first tab')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'First', selected: true })).toBeTruthy();
    expect(harness.history.location.pathname).toBe('/p/money/page');
  });

  it('/p/x/page/second shows the second tab', async () => {
    await app('/p/money/page/second');
    expect(await screen.findByText('second tab')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Second', selected: true })).toBeTruthy();
  });

  it('switching tabs with a dirty surface on the first asks before leaving', async () => {
    const harness = await app('/p/money/page/first');
    await screen.findByText('first tab');
    await userEvent.click(screen.getByRole('tab', { name: 'Second' }));
    expect(await screen.findByRole('dialog', { name: 'Save your changes?' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(harness.history.location.pathname).toBe('/p/money/page/first');
    expect(screen.getByText('first tab')).toBeTruthy();
    // The focus goes back to the tab list (the selected tab: focusing Second would select it).
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'First' }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('an old path in redirects replaces the URL with the target', async () => {
    const harness = await app('/p/money/old');
    expect(await screen.findByText('second tab')).toBeTruthy();
    expect(harness.history.location.pathname).toBe('/p/money/page/second');
    const kept = await app('/p/money/old?from=mail#top');
    await waitFor(() => {
      expect(kept.history.location.pathname).toBe('/p/money/page/second');
    });
    expect(kept.history.location.search).toBe('?from=mail');
    expect(kept.history.location.hash).toBe('#top');
    const other = await app('/p/money/gone');
    await waitFor(() => {
      expect(other.history.location.pathname).toBe('/admin/logs');
    });
  });

  it('an unknown tab path shows Page not found', async () => {
    await app('/p/money/page/third');
    expect(await screen.findByText('Page not found')).toBeTruthy();
  });
});
