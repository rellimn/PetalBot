import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, modUser, renderApp } from './harness.tsx';

const values = {
  text: '#f1e8f0',
  surface: '#251d29',
  accent: '#f49ac1',
  'font-body': 'Nunito Sans',
  radius: '6px',
};
const fixed = [
  { name: 'text', group: 'colors', kind: 'color' },
  { name: 'surface', group: 'colors', kind: 'color' },
  { name: 'accent', group: 'colors', kind: 'color' },
  { name: 'font-body', group: 'fonts', kind: 'font' },
  { name: 'radius', group: 'radius', kind: 'size' },
];
const petal = { id: 'petal', name: 'Petal', builtIn: true, values, usedBy: [] };
const halloween = {
  id: 'h1',
  name: 'Halloween',
  builtIn: false,
  values: { ...values, accent: '#ff8800' },
  usedBy: [],
};
const list = (activeId = 'petal') => ({
  activeId,
  themes: [petal, halloween],
  ownTokens: [],
  fixed,
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** happy-dom's CSS.supports accepts everything: colors here are hex or a few names. */
const realisticSupports = () => {
  // happy-dom hands out a new CSS object on every access, so the global is replaced.
  vi.stubGlobal('CSS', {
    supports: (property: string, value: string) =>
      property === 'color'
        ? /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) || ['gold', 'red', 'pink'].includes(value)
        : true,
  });
};

/** The footer's Close (the dialog's X button is named Close too). */
const footerClose = (dialog: HTMLElement): HTMLElement => {
  const buttons = within(dialog).getAllByRole('button', { name: 'Close' });
  const last = buttons.at(-1);
  if (last === undefined) throw new Error('no Close button');
  return last;
};

const openMenu = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name: `${name} actions` }));
};

const openTheme = async (name: string) => {
  const themes = await screen.findByRole('navigation', { name: 'Themes' });
  await userEvent.click(within(themes).getByRole('button', { name: new RegExp(name) }));
};

describe('stream themes page', () => {
  it('shows Stream themes in the admin sidebar', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Stream themes' })).toBeTruthy();
  });

  it('shows mods without Edit themes the themes read-only', async () => {
    await renderApp({
      path: '/admin/themes',
      user: modUser,
      routes: { 'GET /api/themes': () => list() },
    });
    await openTheme('Halloween');
    expect(await screen.findByText("Mods can't edit themes.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About editing themes' })).toBeTruthy();
    for (const name of ['Make active', 'Halloween actions', 'Save', 'Manage...']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByLabelText<HTMLInputElement>('accent').disabled).toBe(true);
  });

  it('lets mods with Edit themes edit', async () => {
    await renderApp({
      path: '/admin/themes',
      user: modUser,
      permissions: { 'core.editThemes': true },
      routes: { 'GET /api/themes': () => list() },
    });
    await openTheme('Halloween');
    expect(await screen.findByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.queryByText("Mods can't edit themes.")).toBeNull();
    await openMenu('Halloween');
    expect(await screen.findByRole('menuitem', { name: 'Delete...' })).toBeTruthy();
  });

  it('shows mods the overlays that pin a theme without links', async () => {
    await renderApp({
      path: '/admin/themes',
      user: modUser,
      routes: {
        'GET /api/themes': () => ({
          ...list(),
          themes: [petal, { ...halloween, usedBy: [{ id: 'o1', name: 'Raids' }] }],
        }),
      },
    });
    await openTheme('Halloween');
    expect(await screen.findByText('Raids')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Raids' })).toBeNull();
  });

  it('lists themes with the active one marked', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list('h1') } });
    const themes = await screen.findByRole('navigation', { name: 'Themes' });
    const active = within(themes).getByRole('button', { name: /Halloween/ });
    // Muted text at the end of the row, not a tag.
    expect(within(active).getByText('Active').className).toMatch(/hint/);
    expect(within(themes).getByRole('button', { name: /Petal/ }).textContent).not.toContain(
      'Active',
    );
  });

  it('filters the themes', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    const themes = await screen.findByRole('navigation', { name: 'Themes' });
    await userEvent.type(within(themes).getByRole('textbox', { name: 'Filter themes' }), 'hallo');
    expect(within(themes).getByRole('button', { name: /Halloween/ })).toBeTruthy();
    expect(within(themes).queryByRole('button', { name: /Petal/ })).toBeNull();
  });

  it('built-in theme is read-only with the note and a visible Duplicate', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list('h1') } });
    await openTheme('Petal');
    expect(await screen.findByText("The built-in theme can't be changed.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('accent').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Petal actions' })).toBeNull();
    // Duplicate stays outermost; Make active (only while another theme is active) sits inside.
    const header = screen.getByRole('heading', { name: 'Petal', level: 2 }).closest('header');
    if (!(header instanceof HTMLElement)) throw new Error('no header');
    const buttons = within(header).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['Make active', 'Duplicate...']);
  });

  it('duplicates a theme with the copy name filled in', async () => {
    const harness = await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => ({
          ...list(),
          themes: [petal, halloween, { ...halloween, id: 'h3', name: 'Petal copy' }],
        }),
        'POST /api/themes': ({ body }) => ({ ...halloween, id: 'h2', ...(body as object) }),
      },
    });
    // Petal is active, so it opens first.
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate...' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText<HTMLInputElement>('Name');
    expect(name.value).toBe('Petal copy 2');
    await userEvent.type(name, '{Enter}');
    await waitFor(() => {
      expect(harness.requests.find((request) => request.method === 'POST')).toMatchObject({
        path: '/api/themes',
        body: { name: 'Petal copy 2', from: 'petal' },
      });
    });
  });

  it('keeps the open theme and its edits when another tab switches the active theme', async () => {
    let active = 'h1';
    const harness = await renderApp({
      path: '/admin/themes',
      routes: { 'GET /api/themes': () => list(active) },
    });
    const accent = await screen.findByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, '#ffaa00');
    active = 'petal';
    await harness.queryClient.invalidateQueries();
    await waitFor(() => {
      expect(
        within(screen.getByRole('navigation', { name: 'Themes' })).getByText('Active'),
      ).toBeTruthy();
    });
    expect(screen.getByRole('heading', { name: 'Halloween', level: 2 })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('accent').value).toBe('#ffaa00');
  });

  it('a color keeps its swatch while the typed value is not a color', async () => {
    realisticSupports();
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    await openTheme('Halloween');
    await userEvent.type(await screen.findByLabelText('accent'), 'x');
    expect(screen.getByLabelText<HTMLInputElement>('Pick accent').value).toBe('#ff8800');
  });

  it('the footer counts several bad values', async () => {
    realisticSupports();
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    await openTheme('Halloween');
    await userEvent.type(await screen.findByLabelText('accent'), 'x');
    await userEvent.type(screen.getByLabelText('text'), 'x');
    expect(screen.getByText('Fix 2 values')).toBeTruthy();
  });

  it('Duplicate asks for the name before asking about unsaved edits', async () => {
    await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => list('h1'),
        'POST /api/themes': ({ body }) => ({ ...halloween, id: 'h2', ...(body as object) }),
      },
    });
    const accent = await screen.findByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, '#ffaa00');
    await openMenu('Halloween');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Duplicate Halloween' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Save your changes?' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('accent').value).toBe('#ffaa00');
  });

  it('saves only the changed values', async () => {
    const harness = await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => list(),
        'PATCH /api/themes/h1': () => halloween,
      },
    });
    await openTheme('Halloween');
    const accent = await screen.findByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, '#ffaa00');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(harness.requests.find((request) => request.method === 'PATCH')).toMatchObject({
        path: '/api/themes/h1',
        body: { values: { accent: '#ffaa00' } },
      });
    });
  });

  it('keeps the editor after a save whose answer has no usedBy', async () => {
    let stored = halloween;
    await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': async () => {
          // A slow refetch: the saved answer shows first.
          await new Promise((resolve) => setTimeout(resolve, 100));
          return { ...list(), themes: [petal, stored] };
        },
        'PATCH /api/themes/h1': () => {
          stored = { ...halloween, values: { ...halloween.values, accent: '#ffaa00' } };
          // The real answer carries no usedBy.
          return { id: stored.id, name: stored.name, builtIn: false, values: stored.values };
        },
      },
    });
    await openTheme('Halloween');
    const accent = await screen.findByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, '#ffaa00');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Halloween' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('accent').value).toBe('#ffaa00');
  });

  it('makes a theme active', async () => {
    const harness = await renderApp({
      path: '/admin/themes',
      routes: { 'GET /api/themes': () => list(), 'PUT /api/themes/active': () => undefined },
    });
    await openTheme('Halloween');
    await userEvent.click(screen.getByRole('button', { name: 'Make active' }));
    await waitFor(() => {
      expect(harness.requests.find((request) => request.method === 'PUT')).toMatchObject({
        path: '/api/themes/active',
        body: { id: 'h1' },
      });
    });
  });

  it('Manage... opens the dialog; adding a token stores it at once', async () => {
    const harness = await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => list(),
        'POST /api/themes/tokens': ({ body }) => body,
      },
    });
    await openTheme('Halloween');
    await userEvent.click(await screen.findByRole('button', { name: 'Manage...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Own tokens' });
    expect(within(dialog).getByText('None yet.')).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText('Name'), 'heart-pink');
    await userEvent.selectOptions(within(dialog).getByLabelText('Kind'), 'color');
    await userEvent.type(within(dialog).getByLabelText('Starting value'), '#ff69b4{Enter}{Enter}');
    await waitFor(() => {
      expect(harness.requests.filter((request) => request.method === 'POST')).toEqual([
        expect.objectContaining({
          path: '/api/themes/tokens',
          body: { name: 'heart-pink', kind: 'color', value: '#ff69b4' },
        }),
      ]);
    });
  });

  it('a value the server refuses shows by the Starting value field', async () => {
    await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => list(),
        'POST /api/themes/tokens': () =>
          apiError(400, 'validation', 'Invalid', {
            issues: [{ path: ['value'], message: 'Too long for the server' }],
          }),
      },
    });
    await openTheme('Halloween');
    await userEvent.click(await screen.findByRole('button', { name: 'Manage...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Own tokens' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'glow');
    await userEvent.type(within(dialog).getByLabelText('Starting value'), '#ff69b4{Enter}');
    const value = within(dialog).getByLabelText('Starting value');
    await waitFor(() => {
      expect(value.getAttribute('aria-invalid')).toBe('true');
    });
    expect(within(dialog).getByLabelText('Name').getAttribute('aria-invalid')).not.toBe('true');
  });

  it("an own token's kind is shown, not changeable", async () => {
    await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => ({
          ...list(),
          ownTokens: [{ name: 'glow', kind: 'color', value: 'pink' }],
        }),
      },
    });
    await openTheme('Halloween');
    await userEvent.click(await screen.findByRole('button', { name: 'Manage...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Own tokens' });
    const row = within(dialog).getByText('glow').closest('li');
    if (!(row instanceof HTMLElement)) throw new Error('no row');
    expect(within(row).getByText('Color')).toBeTruthy();
    expect(within(row).queryByRole('combobox')).toBeNull();
  });

  it('a taken name shows by the Name field', async () => {
    const harness = await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => ({
          ...list(),
          ownTokens: [{ name: 'heart', kind: 'color', value: 'pink' }],
        }),
      },
    });
    await openTheme('Halloween');
    await userEvent.click(await screen.findByRole('button', { name: 'Manage...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Own tokens' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'heart');
    expect(within(dialog).getByText('A token with this name exists.')).toBeTruthy();
    await userEvent.clear(within(dialog).getByLabelText('Name'));
    await userEvent.type(within(dialog).getByLabelText('Name'), 'accent');
    expect(within(dialog).getByText('A token with this name exists.')).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText('Starting value'), 'red{Enter}');
    expect(harness.requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('the theme draft survives opening and closing the dialog', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    await openTheme('Halloween');
    const accent = await screen.findByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, 'gold');
    await userEvent.click(screen.getByRole('button', { name: 'Manage...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Own tokens' });
    await userEvent.click(footerClose(dialog));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByLabelText<HTMLInputElement>('accent').value).toBe('gold');
  });

  it('no Manage... without Edit themes', async () => {
    await renderApp({
      path: '/admin/themes',
      user: modUser,
      routes: { 'GET /api/themes': () => list() },
    });
    await openTheme('Halloween');
    await screen.findByRole('heading', { name: 'Halloween' });
    expect(screen.queryByRole('button', { name: 'Manage...' })).toBeNull();
  });

  it('shows why a theme cannot be deleted', async () => {
    await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => list(),
        'DELETE /api/themes/h1': () => apiError(409, 'in_use', 'Pinned by: Main scene'),
      },
    });
    await openTheme('Halloween');
    await openMenu('Halloween');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete...' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    // Exact text: a regex also matches Radix's hidden announcement copy of the toast.
    expect(await screen.findByText('Pinned by: Main scene')).toBeTruthy();
  });

  it('switching themes with an edit asks once and Keep editing keeps it', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    await openTheme('Halloween');
    const accent = await screen.findByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, 'gold');
    await openTheme('Petal');
    const dialog = await screen.findByRole('dialog', { name: 'Save your changes?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByLabelText<HTMLInputElement>('accent').value).toBe('gold');
    expect(screen.getByRole('heading', { name: 'Halloween' })).toBeTruthy();
  });

  it('a bad color shows the error and Save waits with it', async () => {
    realisticSupports();
    const harness = await renderApp({
      path: '/admin/themes',
      routes: { 'GET /api/themes': () => list() },
    });
    await openTheme('Halloween');
    const accent = await screen.findByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, '#ff88a');
    expect(screen.getByText('Enter a color, like #f49ac1')).toBeTruthy();
    // The footer names the field: the surface has many.
    expect(screen.getByText('accent: Enter a color, like #f49ac1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    expect(harness.requests.some((request) => request.method === 'PATCH')).toBe(false);
  });

  it('Delete is disabled with This is the active theme', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list('h1') } });
    await openTheme('Halloween');
    await openMenu('Halloween');
    const item = await screen.findByRole('menuitem', { name: 'Delete...' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.textContent).toContain('This is the active theme');
  });

  it('Delete is disabled with Pinned by Raids', async () => {
    await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => ({
          ...list(),
          themes: [petal, { ...halloween, usedBy: [{ id: 'o1', name: 'Raids' }] }],
        }),
      },
    });
    await openTheme('Halloween');
    expect(await screen.findByRole('link', { name: 'Raids' })).toHaveProperty(
      'pathname',
      '/admin/overlays/o1',
    );
    await openMenu('Halloween');
    const item = await screen.findByRole('menuitem', { name: 'Delete...' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.textContent).toContain('Pinned by Raids');
  });

  it('Make active is absent on the active theme and outermost otherwise', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    await openTheme('Petal');
    await screen.findByRole('heading', { name: 'Petal' });
    expect(screen.queryByRole('button', { name: 'Make active' })).toBeNull();
    await openTheme('Halloween');
    const make = await screen.findByRole('button', { name: 'Make active' });
    const menu = screen.getByRole('button', { name: 'Halloween actions' });
    // The menu sits on the inner edge, left of the main action.
    expect(menu.compareDocumentPosition(make) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('themes failure shows LoadFailed with retry', async () => {
    let fail = true;
    await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => (fail ? apiError(500, 'internal', 'Boom') : list()),
      },
    });
    expect(await screen.findByText("Couldn't load stream themes.")).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('navigation', { name: 'Themes' })).toBeTruthy();
  });

  it('previews edited values in the sample', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    await openTheme('Halloween');
    const accent = await screen.findByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, 'gold');
    const sample = screen.getByTestId('theme-sample');
    expect(sample.style.getPropertyValue('--theme-accent')).toBe('gold');
  });

  it('keeps a pending edit when its own token is renamed', async () => {
    let tokens = [{ name: 'heart', kind: 'color', value: 'pink' }];
    let theme: typeof halloween & { values: Record<string, string> } = {
      ...halloween,
      values: { ...halloween.values, heart: 'pink' },
    };
    const harness = await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => ({ ...list(), themes: [petal, theme], ownTokens: tokens }),
        'PATCH /api/themes/tokens/heart': () => {
          tokens = [{ name: 'heart-pink', kind: 'color', value: 'pink' }];
          const { heart, ...rest } = theme.values;
          theme = { ...theme, values: { ...rest, 'heart-pink': heart ?? '' } };
          return undefined;
        },
        'PATCH /api/themes/h1': () => theme,
      },
    });
    await openTheme('Halloween');
    const heart = await screen.findByLabelText<HTMLInputElement>('heart');
    await userEvent.clear(heart);
    await userEvent.type(heart, 'red');
    const accent = screen.getByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, 'gold');
    await userEvent.click(screen.getByRole('button', { name: 'Manage...' }));
    const manage = await screen.findByRole('dialog', { name: 'Own tokens' });
    await userEvent.click(within(manage).getByRole('button', { name: 'Rename heart' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename heart' });
    const name = within(dialog).getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'heart-pink{Enter}');
    expect(await within(manage).findByText('heart-pink')).toBeTruthy();
    await userEvent.click(footerClose(manage));
    expect((await screen.findByLabelText<HTMLInputElement>('heart-pink')).value).toBe('red');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(
        harness.requests.find((r) => r.method === 'PATCH' && r.path === '/api/themes/h1')?.body,
      ).toEqual({ values: { accent: 'gold', 'heart-pink': 'red' } });
    });
  });

  it('asks before removing an own token and drops its pending edit', async () => {
    let tokens = [{ name: 'heart', kind: 'color', value: 'pink' }];
    const harness = await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => ({
          ...list(),
          themes: [petal, { ...halloween, values: { ...halloween.values, heart: 'pink' } }],
          ownTokens: tokens,
        }),
        'DELETE /api/themes/tokens/heart': () => {
          tokens = [];
          return undefined;
        },
        'PATCH /api/themes/h1': () => halloween,
      },
    });
    await openTheme('Halloween');
    const heart = await screen.findByLabelText<HTMLInputElement>('heart');
    await userEvent.clear(heart);
    await userEvent.type(heart, 'red');
    const accent = screen.getByLabelText<HTMLInputElement>('accent');
    await userEvent.clear(accent);
    await userEvent.type(accent, 'gold');
    await userEvent.click(screen.getByRole('button', { name: 'Manage...' }));
    const manage = await screen.findByRole('dialog', { name: 'Own tokens' });
    await userEvent.click(within(manage).getByRole('button', { name: 'Remove heart' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove heart?' });
    expect(harness.requests.some((r) => r.method === 'DELETE')).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(await within(manage).findByText('None yet.')).toBeTruthy();
    await userEvent.click(footerClose(manage));
    await waitFor(() => {
      expect(screen.queryByLabelText('heart')).toBeNull();
    });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(
        harness.requests.find((r) => r.method === 'PATCH' && r.path === '/api/themes/h1')?.body,
      ).toEqual({ values: { accent: 'gold' } });
    });
  });
});
