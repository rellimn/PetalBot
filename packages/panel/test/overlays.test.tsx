import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiError, modUser, pluginInfo, renderApp, reply } from './harness.tsx';

const jsonSchemaOf = (config: z.ZodObject) =>
  z.toJSONSchema(config, { io: 'input', unrepresentable: 'any' });
const schema = jsonSchemaOf(
  z.object({
    counter: z.string().describe('Counter to show'),
    durationMs: z.number().int().min(100).default(5000),
  }),
);
const declared = { pluginId: 'alerts', overlay: 'box', schema, hasBundle: true };
const instance = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  pluginId: 'alerts',
  overlay: 'box',
  name,
  config: {},
  createdAt: 1,
  rotatedAt: 1,
  theme: { pinned: null, overrides: {} },
  ...extra,
});
const plugins = [
  pluginInfo('alerts', { panel: undefined }),
  pluginInfo('quotes', { state: 'disabled', enabled: false, panel: undefined }),
];
const URL_A = 'http://panel.test/overlay/alerts/box/n1?t=tok';

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

describe('Admin > Overlays', () => {
  it('lists instances grouped by overlay and marks stopped plugins', async () => {
    await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: {
        'GET /api/overlays': () => ({
          instances: [
            instance('a', 'Gaming'),
            instance('b', 'Chatting'),
            instance('c', 'Quotes', { pluginId: 'quotes', overlay: 'ticker' }),
          ],
          overlays: [declared],
        }),
      },
    });
    const box = await screen.findByRole('region', { name: 'alerts > box' });
    expect(within(box).getByRole('link', { name: /Gaming/ })).toBeTruthy();
    expect(within(box).getByRole('link', { name: /Chatting/ })).toBeTruthy();
    // Running plugins are not marked; a stopped one says so.
    expect(within(box).queryByText('Alerts is running')).toBeNull();
    const ticker = screen.getByRole('region', { name: 'quotes > ticker' });
    expect(within(ticker).getByText('Quotes is not running')).toBeTruthy();
    expect(screen.getByText('Select an instance')).toBeTruthy();
  });

  it('filters the instances', async () => {
    await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: {
        'GET /api/overlays': () => ({
          instances: [instance('a', 'Gaming'), instance('b', 'Chatting')],
          overlays: [declared],
        }),
      },
    });
    const list = await screen.findByRole('navigation', { name: 'Overlay instances' });
    await userEvent.type(within(list).getByRole('textbox', { name: 'Filter overlays' }), 'Gam');
    expect(within(list).getByRole('link', { name: /Gaming/ })).toBeTruthy();
    expect(within(list).queryByRole('link', { name: /Chatting/ })).toBeNull();
  });

  it('creates an instance and shows its URL once', async () => {
    let instances = [instance('a', 'Gaming')];
    const harness = await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances, overlays: [declared] }),
        'POST /api/overlays': ({ body }) => {
          const created = instance('n1', (body as { name: string }).name);
          instances = [...instances, created];
          return reply(201, { instance: created, token: 'tok', url: URL_A });
        },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New instance' }));
    const dialog = await screen.findByRole('dialog', { name: 'New overlay instance' });
    expect(within(dialog).getByLabelText<HTMLSelectElement>('Overlay').value).toBe('alerts/box');
    expect(within(dialog).getByLabelText<HTMLInputElement>('Counter').value).toBe('');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Just Chatting');
    await userEvent.type(within(dialog).getByLabelText('Counter'), 'c1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));

    const shown = await screen.findByRole('dialog', { name: 'Just Chatting is ready' });
    expect(harness.requests.find((request) => request.method === 'POST')).toMatchObject({
      path: '/api/overlays',
      body: {
        pluginId: 'alerts',
        overlay: 'box',
        name: 'Just Chatting',
        config: { counter: 'c1' },
      },
    });
    expect(within(shown).getByLabelText<HTMLInputElement>('Browser source URL').value).toBe(URL_A);
    await userEvent.click(within(shown).getByRole('button', { name: 'Copy URL' }));
    expect(writeText).toHaveBeenCalledWith(URL_A);
    expect(await screen.findByText('URL copied')).toBeTruthy();
    await userEvent.click(within(shown).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Just Chatting is ready' })).toBeNull();
    });
    expect(harness.history.location.pathname).toBe('/admin/overlays/n1');
    expect(await screen.findByRole('heading', { name: 'Just Chatting' })).toBeTruthy();
  });

  it('checks the name and shows validation errors in the create dialog', async () => {
    const harness = await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances: [], overlays: [declared] }),
        'POST /api/overlays': () =>
          apiError(400, 'validation', 'Invalid config', {
            issues: [{ path: ['config', 'counter'], message: 'No counter "x"' }],
          }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New instance' }));
    const dialog = await screen.findByRole('dialog', { name: 'New overlay instance' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(within(dialog).getByText('Give the instance a name.')).toBeTruthy();
    expect(harness.requests.some((request) => request.method === 'POST')).toBe(false);

    await userEvent.type(within(dialog).getByLabelText('Name'), 'Main');
    await userEvent.type(within(dialog).getByLabelText('Counter'), 'x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(await within(dialog).findByText('No counter "x"')).toBeTruthy();
    expect(harness.requests.at(-1)).toMatchObject({
      method: 'POST',
      body: { name: 'Main', config: { counter: 'x' } },
    });
  });

  it('asks only for required fields without a default', async () => {
    await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: { 'GET /api/overlays': () => ({ instances: [], overlays: [declared] }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New instance' }));
    const dialog = await screen.findByRole('dialog', { name: 'New overlay instance' });
    expect(within(dialog).getByLabelText('Counter')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Duration ms')).toBeNull();
  });

  it('shows no configuration when every field has a default', async () => {
    const defaults = {
      ...declared,
      schema: jsonSchemaOf(z.object({ durationMs: z.number().int().min(100).default(5000) })),
    };
    const harness = await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances: [], overlays: [defaults] }),
        'POST /api/overlays': () =>
          reply(201, { instance: instance('n1', 'Main'), token: 'tok', url: URL_A }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New instance' }));
    const dialog = await screen.findByRole('dialog', { name: 'New overlay instance' });
    expect(within(dialog).queryByRole('group', { name: 'Configuration' })).toBeNull();
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Main');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await screen.findByRole('dialog', { name: 'Main is ready' });
    expect(harness.requests.find((request) => request.method === 'POST')).toMatchObject({
      body: { name: 'Main', config: {} },
    });
  });

  it('shows issues on fields it does not show in the banner', async () => {
    await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances: [], overlays: [declared] }),
        'POST /api/overlays': () =>
          apiError(400, 'validation', 'Invalid config', {
            issues: [
              { path: ['config', 'durationMs'], message: 'Too small: expected number to be >=100' },
            ],
          }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New instance' }));
    const dialog = await screen.findByRole('dialog', { name: 'New overlay instance' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Main');
    await userEvent.type(within(dialog).getByLabelText('Counter'), 'c1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(await within(dialog).findByText('Too small: expected number to be >=100')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Duration ms')).toBeNull();
  });

  it('rotates the token after confirmation and shows the new URL', async () => {
    await renderApp({
      path: '/admin/overlays/a',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances: [instance('a', 'Gaming')], overlays: [declared] }),
        'POST /api/overlays/a/rotate': () => ({
          instance: instance('a', 'Gaming', { rotatedAt: 2 }),
          token: 't2',
          url: 'http://panel.test/overlay/alerts/box/a?t=t2',
        }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Gaming actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rotate token...' }));
    const confirm = await screen.findByRole('dialog', { name: 'Rotate the token of Gaming?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Rotate token' }));
    const shown = await screen.findByRole('dialog', { name: 'New URL for Gaming' });
    expect(within(shown).getByLabelText<HTMLInputElement>('Browser source URL').value).toBe(
      'http://panel.test/overlay/alerts/box/a?t=t2',
    );
  });

  it('Delete confirms and returns to the list', async () => {
    let instances = [instance('a', 'Gaming')];
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances, overlays: [declared] }),
        'DELETE /api/overlays/a': () => {
          instances = [];
          return undefined;
        },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Gaming actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete...' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete Gaming?' });
    expect(
      within(confirm).getByText(
        'Its URL stops working at once and the instance is deleted. This cannot be undone.',
      ),
    ).toBeTruthy();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Deleted Gaming')).toBeTruthy();
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/admin/overlays');
    });
    expect(await screen.findByText('No overlay instances')).toBeTruthy();
  });

  it('Delete with unsaved edits does not ask to save the deleted instance', async () => {
    let instances = [instance('a', 'Gaming')];
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances, overlays: [declared] }),
        'DELETE /api/overlays/a': () => {
          instances = [];
          return undefined;
        },
      },
    });
    await userEvent.type(await screen.findByLabelText('Name'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Gaming actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete...' }));
    const confirm = await screen.findByRole('dialog', { name: /Delete/ });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/admin/overlays');
    });
    expect(screen.queryByRole('dialog', { name: 'Save your changes?' })).toBeNull();
  });

  it('an empty required field says what to fill in and Create sends nothing', async () => {
    const harness = await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: { 'GET /api/overlays': () => ({ instances: [], overlays: [declared] }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New instance' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('Enter a value')).toBeNull();
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Gaming{Enter}');
    expect(await within(dialog).findByText('Enter a value')).toBeTruthy();
    expect(harness.requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('Enter in New instance creates once', async () => {
    let instances = [instance('a', 'Gaming')];
    const harness = await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances, overlays: [declared] }),
        'POST /api/overlays': async ({ body }) => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          const created = instance('n1', (body as { name: string }).name);
          instances = [...instances, created];
          return reply(201, { instance: created, token: 'tok', url: URL_A });
        },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New instance' }));
    const dialog = await screen.findByRole('dialog', { name: 'New overlay instance' });
    await userEvent.type(within(dialog).getByLabelText('Counter'), 'c1');
    const name = within(dialog).getByLabelText('Name');
    await userEvent.type(name, 'Main{Enter}{Enter}');
    await screen.findByRole('dialog', { name: 'Main is ready' });
    expect(harness.requests.filter((request) => request.method === 'POST')).toHaveLength(1);
  });

  it('the New instance dialog focuses its first field', async () => {
    await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: { 'GET /api/overlays': () => ({ instances: [], overlays: [declared] }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New instance' }));
    const dialog = await screen.findByRole('dialog', { name: 'New overlay instance' });
    await waitFor(() => {
      expect(document.activeElement).toBe(within(dialog).getByLabelText('Overlay'));
    });
  });

  it('overlays failure shows LoadFailed with retry', async () => {
    let fail = true;
    await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: {
        'GET /api/overlays': () =>
          fail
            ? apiError(500, 'internal', 'Boom')
            : { instances: [instance('a', 'Gaming')], overlays: [declared] },
      },
    });
    expect(await screen.findByText("Couldn't load overlays.")).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /Gaming/ })).toBeTruthy();
  });

  it('at narrow width the detail replaces the list with a back link', async () => {
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances: [instance('a', 'Gaming')], overlays: [declared] }),
      },
    });
    await screen.findByRole('heading', { name: 'Gaming' });
    const root = screen
      .getByRole('navigation', { name: 'Overlay instances' })
      .closest('[data-show]');
    expect(root?.getAttribute('data-show')).toBe('detail');
    await userEvent.click(screen.getByRole('button', { name: 'Overlays' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/admin/overlays');
    });
    expect(root?.getAttribute('data-show')).toBe('list');
  });

  it('the instance menu has Rotate token... and Delete...', async () => {
    await renderApp({
      path: '/admin/overlays/a',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances: [instance('a', 'Gaming')], overlays: [declared] }),
      },
    });
    expect(await screen.findByRole('heading', { name: 'Gaming' })).toBeTruthy();
    expect(screen.getByText('alerts > box')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Gaming actions' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Rotate token...',
      'Delete...',
    ]);
  });

  it('the preview is labelled Preview (saved settings)', async () => {
    await renderApp({
      path: '/admin/overlays/a',
      plugins,
      routes: {
        'GET /api/overlays': () => ({ instances: [instance('a', 'Gaming')], overlays: [declared] }),
      },
    });
    expect(await screen.findByRole('heading', { name: 'Preview (saved settings)' })).toBeTruthy();
  });

  it('says when no running plugin declares an overlay', async () => {
    await renderApp({
      path: '/admin/overlays',
      plugins,
      routes: { 'GET /api/overlays': () => ({ instances: [], overlays: [] }) },
    });
    expect(await screen.findByText('No running plugin declares an overlay.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New instance' })).toHaveProperty('disabled', true);
  });

  it('is for owners only and linked from the admin section', async () => {
    await renderApp({ path: '/admin/overlays', user: modUser, plugins });
    expect(await screen.findByText('This page is for owners.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Overlays' })).toBeNull();
  });
});
