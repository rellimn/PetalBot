import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { pluginInfo, renderApp, type Handler } from './harness.tsx';

const schema = z.toJSONSchema(z.object({ durationMs: z.number().int().default(5000) }), {
  io: 'input',
  unrepresentable: 'any',
});
const declared = { pluginId: 'alerts', overlay: 'box', schema, hasBundle: true };
const gaming = {
  id: 'a',
  pluginId: 'alerts',
  overlay: 'box',
  name: 'Gaming',
  config: { durationMs: 3000 },
  createdAt: 1,
  rotatedAt: 1,
  theme: { pinned: null, overrides: {} },
};
const values = { text: '#f1e8f0', accent: '#f49ac1' };
const themes = {
  activeId: 'petal',
  themes: [
    { id: 'petal', name: 'Petal', builtIn: true, values, usedBy: [] },
    {
      id: 'h1',
      name: 'Halloween',
      builtIn: false,
      values: { ...values, accent: '#ff8800' },
      usedBy: [],
    },
  ],
  ownTokens: [],
  fixed: [
    { name: 'text', group: 'colors', kind: 'color' },
    { name: 'accent', group: 'colors', kind: 'color' },
  ],
};

beforeEach(() => {
  localStorage.clear();
});

async function setup(instance = gaming, running = true) {
  const routes: Record<string, Handler> = {
    'GET /api/overlays': () => ({ instances: [instance], overlays: running ? [declared] : [] }),
    'GET /api/themes': () => themes,
    'PATCH /api/overlays/a': ({ body }) => ({ ...instance, ...(body as object) }),
  };
  const harness = await renderApp({
    path: '/admin/overlays/a',
    plugins: [
      running
        ? pluginInfo('alerts', { panel: undefined })
        : pluginInfo('alerts', { state: 'disabled', enabled: false, panel: undefined }),
    ],
    routes,
  });
  const section = await screen.findByRole('group', { name: 'Theme' });
  return { harness, section };
}

const patch = (harness: Awaited<ReturnType<typeof setup>>['harness']) =>
  harness.requests.find((request) => request.method === 'PATCH');

describe('overlay theme section', () => {
  it('follows the active theme by default', async () => {
    const { section } = await setup();
    const select = await within(section).findByLabelText<HTMLSelectElement>('Stream theme');
    await waitFor(() => {
      expect(select.selectedOptions[0]?.textContent).toBe('Active theme (Petal)');
    });
  });

  it('pins a theme and saves it', async () => {
    const { harness, section } = await setup();
    const select = await within(section).findByLabelText<HTMLSelectElement>('Stream theme');
    await waitFor(() => {
      expect(within(select).getByRole('option', { name: 'Halloween' })).toBeTruthy();
    });
    await userEvent.selectOptions(select, 'h1');
    await userEvent.click(within(section).getByRole('button', { name: 'Save theme' }));
    await waitFor(() => {
      expect(patch(harness)).toMatchObject({
        path: '/api/overlays/a',
        body: { theme: { pinned: 'h1', overrides: {} } },
      });
    });
  });

  it('adds an override starting from the theme value', async () => {
    const { harness, section } = await setup();
    await within(section).findByRole('option', { name: 'accent' });
    await userEvent.selectOptions(within(section).getByLabelText('Token to override'), 'accent');
    await userEvent.click(within(section).getByRole('button', { name: 'Add override' }));
    const input = within(section).getByLabelText<HTMLInputElement>('accent');
    expect(input.value).toBe('#f49ac1');
    await userEvent.clear(input);
    await userEvent.type(input, 'gold');
    await userEvent.click(within(section).getByRole('button', { name: 'Save theme' }));
    await waitFor(() => {
      expect(patch(harness)?.body).toEqual({
        theme: { pinned: null, overrides: { accent: 'gold' } },
      });
    });
  });

  it('removes an override', async () => {
    const { harness, section } = await setup({
      ...gaming,
      theme: { pinned: null, overrides: { accent: 'gold' } },
    });
    await userEvent.click(await within(section).findByRole('button', { name: 'Remove accent' }));
    await userEvent.click(within(section).getByRole('button', { name: 'Save theme' }));
    await waitFor(() => {
      expect(patch(harness)?.body).toEqual({ theme: { pinned: null, overrides: {} } });
    });
  });

  it('shows the theme section while the plugin is not running', async () => {
    const { section } = await setup(gaming, false);
    expect(within(section).getByRole('button', { name: 'Save theme' })).toBeTruthy();
  });
});
