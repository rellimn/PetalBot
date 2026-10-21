import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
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

const openTheme = async (name: string) => {
  const themes = await screen.findByRole('list', { name: 'Themes' });
  await userEvent.click(within(themes).getByRole('button', { name: new RegExp(name) }));
};

describe('stream themes page', () => {
  it('shows Stream themes in the admin sidebar for owners only', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Stream themes' })).toBeTruthy();
  });

  it('hides the link from mods', async () => {
    await renderApp({ path: '/', user: modUser });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('link', { name: 'Stream themes' })).toBeNull();
  });

  it('lists themes with the active one marked', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list('h1') } });
    const themes = await screen.findByRole('list', { name: 'Themes' });
    const active = within(themes).getByRole('button', { name: /Halloween/ });
    expect(within(active).getByText('Active')).toBeTruthy();
    expect(within(themes).getByRole('button', { name: /Petal/ }).textContent).not.toContain(
      'Active',
    );
  });

  it('shows the built-in theme read-only with Duplicate', async () => {
    await renderApp({ path: '/admin/themes', routes: { 'GET /api/themes': () => list() } });
    await openTheme('Petal');
    expect(
      await screen.findByText('Built-in (read-only)', { selector: 'p, span, div' }),
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('accent').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
  });

  it('duplicates a theme under a new name', async () => {
    const harness = await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => list(),
        'POST /api/themes': ({ body }) => ({ ...halloween, id: 'h2', ...(body as object) }),
      },
    });
    await openTheme('Petal');
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Spooky');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Duplicate' }));
    await waitFor(() => {
      expect(harness.requests.find((request) => request.method === 'POST')).toMatchObject({
        path: '/api/themes',
        body: { name: 'Spooky', from: 'petal' },
      });
    });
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

  it('adds an own token', async () => {
    const harness = await renderApp({
      path: '/admin/themes',
      routes: {
        'GET /api/themes': () => list(),
        'POST /api/themes/tokens': ({ body }) => body,
      },
    });
    await openTheme('Halloween');
    await userEvent.click(screen.getByRole('button', { name: 'Add token' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'heart-pink');
    await userEvent.selectOptions(within(dialog).getByLabelText('Kind'), 'color');
    await userEvent.type(within(dialog).getByLabelText('Starting value'), '#ff69b4');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add token' }));
    await waitFor(() => {
      expect(harness.requests.find((request) => request.method === 'POST')).toMatchObject({
        path: '/api/themes/tokens',
        body: { name: 'heart-pink', kind: 'color', value: '#ff69b4' },
      });
    });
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
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/Pinned by: Main scene/)).toBeTruthy();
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
});
