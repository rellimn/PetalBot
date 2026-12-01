import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineContract } from '@petalbot/sdk';
import { definePanel, type RuntimeOverlayConfigureProps } from '@petalbot/ui-sdk';
import { apiError, pluginInfo, renderApp } from './harness.tsx';

const schema = z.toJSONSchema(z.object({ durationMs: z.number().int().min(100).default(5000) }), {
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
const running = [pluginInfo('alerts', { panel: undefined })];
const stopped = [pluginInfo('alerts', { state: 'disabled', enabled: false, panel: undefined })];

beforeEach(() => {
  localStorage.clear();
});

/** The Configuration surface (the Theme surface has its own Save). */
const config = () => within(screen.getByRole('region', { name: 'Configuration' }));

describe('editing an overlay instance', () => {
  it('renames and saves the config of a running overlay', async () => {
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: {
        'GET /api/overlays': () => ({ instances: [gaming], overlays: [declared] }),
        'PATCH /api/overlays/a': ({ body }) => ({ ...gaming, ...(body as object) }),
      },
    });
    const name = await screen.findByLabelText<HTMLInputElement>('Name');
    expect(name.value).toBe('Gaming');
    const duration = screen.getByLabelText<HTMLInputElement>('Duration ms');
    expect(duration.value).toBe('3000');
    await userEvent.clear(name);
    await userEvent.type(name, 'Just Chatting');
    await userEvent.clear(duration);
    await userEvent.type(duration, '4000');
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(harness.requests.find((request) => request.method === 'PATCH')).toMatchObject({
      path: '/api/overlays/a',
      body: { name: 'Just Chatting', config: { durationMs: 4000 } },
    });
  });

  it('keeps config values the form cannot edit when saving', async () => {
    const richSchema = z.toJSONSchema(
      z.object({
        durationMs: z.number().int().default(5000),
        colors: z.array(z.object({ hex: z.string() })).default([]),
      }),
      { io: 'input', unrepresentable: 'any' },
    );
    const rich = { ...gaming, config: { durationMs: 3000, colors: [{ hex: '#ff0000' }] } };
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: {
        'GET /api/overlays': () => ({
          instances: [rich],
          overlays: [{ ...declared, schema: richSchema }],
        }),
        'PATCH /api/overlays/a': ({ body }) => ({ ...rich, ...(body as object) }),
      },
    });
    const name = await screen.findByLabelText<HTMLInputElement>('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Renamed');
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(harness.requests.find((request) => request.method === 'PATCH')?.body).toEqual({
      name: 'Renamed',
      config: { durationMs: 3000, colors: [{ hex: '#ff0000' }] },
    });
  });

  it('maps validation errors onto the name and config fields', async () => {
    await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: {
        'GET /api/overlays': () => ({ instances: [gaming], overlays: [declared] }),
        'PATCH /api/overlays/a': () =>
          apiError(400, 'validation', 'Invalid', {
            issues: [
              { path: ['name'], message: 'Too big: expected string to have <=40 characters' },
              { path: ['config', 'durationMs'], message: 'Too small: expected number to be >=100' },
              { path: ['config'], message: 'Something about the whole config' },
            ],
          }),
      },
    });
    await userEvent.type(await screen.findByLabelText('Name'), '!');
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Too big: expected string to have <=40 characters'),
    ).toBeTruthy();
    expect(screen.getByText('Too small: expected number to be >=100')).toBeTruthy();
    expect(
      screen
        .getAllByRole('alert')
        .some((alert) => alert.textContent.includes('Something about the whole config')),
    ).toBe(true);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('only renames instances of stopped plugins and says why', async () => {
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins: stopped,
      routes: {
        'GET /api/overlays': () => ({ instances: [gaming], overlays: [] }),
        'PATCH /api/overlays/a': ({ body }) => ({ ...gaming, ...(body as object) }),
      },
    });
    expect(
      await screen.findByText(
        'Alerts is not running. The configuration and the preview are available while it runs.',
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Duration ms')).toBeNull();
    expect(screen.queryByTitle('Preview of Gaming')).toBeNull();
    await userEvent.type(screen.getByLabelText('Name'), ' 2');
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(harness.requests.find((request) => request.method === 'PATCH')?.body).toEqual({
      name: 'Gaming 2',
    });
  });

  it('an unconfigured instance asks for its required settings before Save', async () => {
    const required = {
      ...declared,
      schema: z.toJSONSchema(z.object({ counter: z.string() }), { io: 'input' }),
    };
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: {
        'GET /api/overlays': () => ({
          instances: [{ ...gaming, config: {} }],
          overlays: [required],
        }),
        'PATCH /api/overlays/a': ({ body }) => ({ ...gaming, ...(body as object) }),
      },
    });
    await screen.findByRole('region', { name: 'Configuration' });
    expect(await config().findByText('Enter a value')).toBeTruthy();
    await userEvent.type(config().getByLabelText('Name'), '!');
    expect(config().getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    await userEvent.type(config().getByLabelText('Counter'), 'c1');
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(harness.requests.find((request) => request.method === 'PATCH')?.body).toMatchObject({
        config: { counter: 'c1' },
      });
    });
  });

  it('Discard restores name and config', async () => {
    await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: { 'GET /api/overlays': () => ({ instances: [gaming], overlays: [declared] }) },
    });
    const name = await screen.findByLabelText<HTMLInputElement>('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Other');
    const duration = screen.getByLabelText<HTMLInputElement>('Duration ms');
    await userEvent.clear(duration);
    await userEvent.type(duration, '9000');
    await userEvent.click(config().getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Gaming');
    expect(screen.getByLabelText<HTMLInputElement>('Duration ms').value).toBe('3000');
    expect(config().getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('selecting another instance with a dirty surface asks', async () => {
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: {
        'GET /api/overlays': () => ({
          instances: [gaming, { ...gaming, id: 'b', name: 'Chatting' }],
          overlays: [declared],
        }),
      },
    });
    await userEvent.type(await screen.findByLabelText('Name'), '!');
    await userEvent.click(screen.getByRole('link', { name: /Chatting/ }));
    await screen.findByRole('dialog', { name: 'Save your changes?' });
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(harness.history.location.pathname).toBe('/admin/overlays/a');
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Gaming!');
  });

  it('previews the instance in a transparent iframe and remembers the toggles', async () => {
    await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: { 'GET /api/overlays': () => ({ instances: [gaming], overlays: [declared] }) },
    });
    const frame = await screen.findByTitle<HTMLIFrameElement>('Preview of Gaming');
    expect(frame.getAttribute('src')).toBe('/overlay/alerts/box/a?preview');
    expect(frame.style.colorScheme).toBe('normal');
    expect(frame.style.width).toBe('1920px');
    await userEvent.selectOptions(screen.getByLabelText('Aspect'), '9:16');
    await userEvent.selectOptions(screen.getByLabelText('Background'), 'dark');
    expect(frame.style.width).toBe('1080px');
    expect(JSON.parse(localStorage.getItem('petalbot.overlay-preview') ?? 'null')).toEqual({
      aspect: '9:16',
      backdrop: 'dark',
    });
  });

  it('starts the preview with the remembered toggles', async () => {
    localStorage.setItem(
      'petalbot.overlay-preview',
      JSON.stringify({ aspect: '4:3', backdrop: 'light' }),
    );
    await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: { 'GET /api/overlays': () => ({ instances: [gaming], overlays: [declared] }) },
    });
    expect((await screen.findByLabelText<HTMLSelectElement>('Aspect')).value).toBe('4:3');
    expect(screen.getByLabelText<HTMLSelectElement>('Background').value).toBe('light');
  });

  it('warns when the plugin has no built bundle for the overlay', async () => {
    await renderApp({
      path: '/admin/overlays/a',
      plugins: running,
      routes: {
        'GET /api/overlays': () => ({
          instances: [gaming],
          overlays: [{ ...declared, hasBundle: false }],
        }),
      },
    });
    expect(
      await screen.findByText(
        'Alerts has no built bundle for this overlay, so it shows nothing. Build the plugin.',
      ),
    ).toBeTruthy();
  });
});

describe("an overlay's own configure form", () => {
  const alerts = defineContract({
    id: 'alerts',
    version: '1.0.0',
    overlays: {
      box: {
        config: z.object({ durationMs: z.number().int().min(100) }),
        events: [],
        rpc: [],
      },
    },
  });
  function BoxForm({
    value,
    onChange,
    issues,
    disabled,
    instanceId,
  }: RuntimeOverlayConfigureProps) {
    const duration = value?.durationMs;
    return (
      <div>
        <p>{value === undefined ? 'Pick a duration' : `custom ${String(duration)}`}</p>
        <p>{`Instance ${instanceId}`}</p>
        {issues.map((issue) => (
          <p key={issue.message}>{`Issue: ${issue.message}`}</p>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            onChange({ durationMs: 4000 });
          }}
        >
          Four seconds
        </button>
        <button
          type="button"
          onClick={() => {
            onChange({ durationMs: 5 });
          }}
        >
          Too short
        </button>
      </div>
    );
  }
  const panel = definePanel(alerts, {
    overlays: { box: { configure: BoxForm as never } },
  });

  it('name and config save in one PATCH from one footer', async () => {
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins: [pluginInfo('alerts')],
      panels: { alerts: panel },
      routes: {
        'GET /api/overlays': () => ({ instances: [gaming], overlays: [declared] }),
        'PATCH /api/overlays/a': ({ body }) => ({ ...gaming, ...(body as object) }),
      },
    });
    expect(await screen.findByText('custom 3000')).toBeTruthy();
    expect(screen.getByText('Instance a')).toBeTruthy();
    expect(screen.queryByLabelText('Duration ms')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Too short' }));
    expect(screen.getByText(/Issue: Too small/)).toBeTruthy();
    expect(screen.getByText('Fix the configuration')).toBeTruthy();
    expect(config().getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: 'Four seconds' }));
    const name = screen.getByLabelText<HTMLInputElement>('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Renamed');
    expect(config().getAllByRole('button', { name: 'Save' })).toHaveLength(1);
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(harness.requests.filter((request) => request.method === 'PATCH')).toEqual([
      expect.objectContaining({
        path: '/api/overlays/a',
        body: { name: 'Renamed', config: { durationMs: 4000 } },
      }),
    ]);
  });

  it('an unparsable stored config shows Fix the configuration and Save waits', async () => {
    const harness = await renderApp({
      path: '/admin/overlays/a',
      plugins: [pluginInfo('alerts')],
      panels: { alerts: panel },
      routes: {
        'GET /api/overlays': () => ({
          instances: [{ ...gaming, config: { look: 'old' } }],
          overlays: [declared],
        }),
        'PATCH /api/overlays/a': ({ body }) => ({ ...gaming, ...(body as object) }),
      },
    });
    expect(await screen.findByText('Pick a duration')).toBeTruthy();
    expect(screen.getByText('The saved settings no longer fit this overlay.')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Name'), '!');
    expect(screen.getByText('Fix the configuration')).toBeTruthy();
    expect(config().getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    expect(harness.requests.some((request) => request.method === 'PATCH')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Four seconds' }));
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(harness.requests.find((request) => request.method === 'PATCH')?.body).toEqual({
        name: 'Gaming!',
        config: { durationMs: 4000 },
      });
    });
  });

  it('a bundle that loads after the instance still shows the stored config', async () => {
    let release: (value: unknown) => void = () => undefined;
    const late = new Promise((resolve) => {
      release = resolve;
    });
    await renderApp({
      path: '/admin/overlays/a',
      plugins: [pluginInfo('alerts')],
      panels: { alerts: () => late.then(() => ({ default: panel })) },
      routes: {
        'GET /api/overlays': () => ({ instances: [gaming], overlays: [declared] }),
      },
    });
    await screen.findByRole('region', { name: 'Configuration' });
    release(undefined);
    expect(await screen.findByText('custom 3000')).toBeTruthy();
    expect(screen.queryByText('Fix the configuration')).toBeNull();
  });

  it('a partial value with schema defaults is clean after Save', async () => {
    const withDefault = defineContract({
      id: 'alerts',
      version: '1.0.0',
      overlays: {
        box: {
          config: z.object({ durationMs: z.number().int().default(3000) }),
          events: [],
          rpc: [],
        },
      },
    });
    function Partial({ onChange }: RuntimeOverlayConfigureProps) {
      return (
        <button
          type="button"
          onClick={() => {
            onChange({});
          }}
        >
          Defaults
        </button>
      );
    }
    let stored: object = { ...gaming, config: { durationMs: 'old' } };
    await renderApp({
      path: '/admin/overlays/a',
      plugins: [pluginInfo('alerts')],
      panels: {
        alerts: definePanel(withDefault, { overlays: { box: { configure: Partial as never } } }),
      },
      routes: {
        'GET /api/overlays': () => ({ instances: [stored], overlays: [declared] }),
        'PATCH /api/overlays/a': ({ body }) => {
          stored = { ...stored, ...(body as object) };
          return stored;
        },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Defaults' }));
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    await waitFor(() => {
      expect(config().queryByText('Unsaved changes')).toBeNull();
    });
  });

  it('a server field error lands by the field', async () => {
    await renderApp({
      path: '/admin/overlays/a',
      plugins: [pluginInfo('alerts')],
      panels: { alerts: panel },
      routes: {
        'GET /api/overlays': () => ({ instances: [gaming], overlays: [declared] }),
        'PATCH /api/overlays/a': () =>
          apiError(400, 'validation', 'Invalid', {
            issues: [{ path: ['config', 'durationMs'], message: 'Not that long' }],
          }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Four seconds' }));
    await userEvent.click(config().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Issue: Not that long')).toBeTruthy();
  });
});
