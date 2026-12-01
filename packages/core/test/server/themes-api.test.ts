import { describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from './helpers.ts';
import { alertsPlugin, modUser } from './fixtures.ts';

async function setup(): Promise<TestServer> {
  return createTestServer({ definitions: { alerts: alertsPlugin() } });
}

const body = async (response: Response): Promise<Record<string, unknown>> =>
  (await response.json()) as Record<string, unknown>;

interface ThemeBody {
  id: string;
  name: string;
  builtIn: boolean;
  values: Record<string, string>;
}

async function createTheme(server: TestServer, name: string): Promise<ThemeBody> {
  const response = await server.request('/api/themes', { method: 'POST', body: { name } });
  expect(response.status).toBe(201);
  return (await response.json()) as ThemeBody;
}

describe('themes API', () => {
  it('lists the built-in theme, the fixed tokens and the active id', async () => {
    const server = await setup();
    const response = await server.request('/api/themes');
    expect(response.status).toBe(200);
    const list = await body(response);
    expect(list).toMatchObject({
      activeId: 'petal',
      themes: [{ id: 'petal', name: 'Petal', builtIn: true, usedBy: [] }],
      ownTokens: [],
    });
    expect(list.fixed).toContainEqual({ name: 'surface', group: 'colors', kind: 'color' });
    await server.close();
  });

  it('creates, renames, edits and deletes a theme', async () => {
    const server = await setup();
    const theme = await createTheme(server, 'Halloween');
    expect(theme).toMatchObject({ name: 'Halloween', builtIn: false });
    const patched = await server.request(`/api/themes/${theme.id}`, {
      method: 'PATCH',
      body: { name: 'Spooky', values: { accent: 'orange' } },
    });
    expect(patched.status).toBe(200);
    expect(await body(patched)).toMatchObject({ name: 'Spooky', values: { accent: 'orange' } });
    const copy = await server.request('/api/themes', {
      method: 'POST',
      body: { name: 'Copy', from: theme.id },
    });
    expect(await body(copy)).toMatchObject({ values: { accent: 'orange' } });
    const taken = await server.request('/api/themes', { method: 'POST', body: { name: 'copy' } });
    expect(taken.status).toBe(409);
    const deleted = await server.request(`/api/themes/${theme.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    const again = await server.request(`/api/themes/${theme.id}`, { method: 'DELETE' });
    expect(again.status).toBe(404);
    await server.close();
  });

  it('refuses to change the built-in theme', async () => {
    const server = await setup();
    const response = await server.request('/api/themes/petal', {
      method: 'PATCH',
      body: { values: { accent: 'red' } },
    });
    expect(response.status).toBe(409);
    await server.close();
  });

  it('refuses a value with ; { or }', async () => {
    const server = await setup();
    const theme = await createTheme(server, 'A');
    const response = await server.request(`/api/themes/${theme.id}`, {
      method: 'PATCH',
      body: { values: { accent: 'red; } body { display: none' } },
    });
    expect(response.status).toBe(400);
    await server.close();
  });

  it('refuses to delete a pinned theme, naming the overlay', async () => {
    const server = await setup();
    const theme = await createTheme(server, 'A');
    const { instance } = server.services.overlays.create('alerts', 'box', 'Main scene', {});
    server.services.themes.setInstance(instance.id, { pinned: theme.id, overrides: {} });
    const response = await server.request(`/api/themes/${theme.id}`, { method: 'DELETE' });
    expect(response.status).toBe(409);
    expect(JSON.stringify(await body(response))).toContain('Main scene');
    const list = await body(await server.request('/api/themes'));
    expect(list.themes).toContainEqual(
      expect.objectContaining({ id: theme.id, usedBy: [{ id: instance.id, name: 'Main scene' }] }),
    );
    await server.close();
  });

  it('refuses to delete the active theme', async () => {
    const server = await setup();
    const theme = await createTheme(server, 'A');
    await server.request('/api/themes/active', { method: 'PUT', body: { id: theme.id } });
    const response = await server.request(`/api/themes/${theme.id}`, { method: 'DELETE' });
    expect(response.status).toBe(409);
    expect(JSON.stringify(await body(response))).toContain('active theme');
    await server.close();
  });

  it('makes a theme active', async () => {
    const server = await setup();
    const theme = await createTheme(server, 'A');
    const response = await server.request('/api/themes/active', {
      method: 'PUT',
      body: { id: theme.id },
    });
    expect(response.status).toBe(204);
    expect(await body(await server.request('/api/themes'))).toMatchObject({ activeId: theme.id });
    const unknown = await server.request('/api/themes/active', {
      method: 'PUT',
      body: { id: 'gone' },
    });
    expect(unknown.status).toBe(404);
    await server.close();
  });

  it('adds, renames and removes an own token', async () => {
    const server = await setup();
    const added = await server.request('/api/themes/tokens', {
      method: 'POST',
      body: { name: 'heart-pink', kind: 'color', value: '#ff69b4' },
    });
    expect(added.status).toBe(201);
    const bad = await server.request('/api/themes/tokens', {
      method: 'POST',
      body: { name: 'surface', kind: 'color', value: 'red' },
    });
    expect(bad.status).toBe(400);
    const renamed = await server.request('/api/themes/tokens/heart-pink', {
      method: 'PATCH',
      body: { name: 'heart' },
    });
    expect(renamed.status).toBe(204);
    expect(await body(await server.request('/api/themes'))).toMatchObject({
      ownTokens: [{ name: 'heart', kind: 'color', value: '#ff69b4' }],
    });
    const removed = await server.request('/api/themes/tokens/heart', { method: 'DELETE' });
    expect(removed.status).toBe(204);
    const missing = await server.request('/api/themes/tokens/heart', { method: 'DELETE' });
    expect(missing.status).toBe(404);
    await server.close();
  });

  it('lets mods read and, with Edit themes, write', async () => {
    const server = await setup();
    expect((await server.request('/api/themes', { as: modUser })).status).toBe(200);
    const theme = await createTheme(server, 'A');
    const spare = await createTheme(server, 'Spare');
    const writes: [string, string, unknown][] = [
      ['POST', '/api/themes', { name: 'B' }],
      ['PATCH', `/api/themes/${theme.id}`, { name: 'C' }],
      ['PUT', '/api/themes/active', { id: theme.id }],
      ['POST', '/api/themes/tokens', { name: 'glow', kind: 'color', value: '#ffffff' }],
      ['DELETE', `/api/themes/${spare.id}`, undefined],
    ];
    const statuses = async () => {
      const result: [string, number | 'ok'][] = [];
      for (const [method, path, payload] of writes) {
        const response = await server.request(path, {
          method,
          as: modUser,
          ...(payload === undefined ? {} : { body: payload }),
        });
        result.push([`${method} ${path}`, response.status < 400 ? 'ok' : response.status]);
      }
      return result;
    };
    server.services.kernel.permissions.setMods('core.editThemes', false);
    expect(await statuses()).toEqual(writes.map(([m, p]) => [`${m} ${p}`, 403]));
    server.services.kernel.permissions.setMods('core.editThemes', true);
    expect(await statuses()).toEqual(writes.map(([m, p]) => [`${m} ${p}`, 'ok']));
    await server.close();
  });
});

describe('overlay theme settings', () => {
  it('stores a pinned theme and overrides with an overlay instance', async () => {
    const server = await setup();
    const theme = await createTheme(server, 'A');
    const { instance } = server.services.overlays.create('alerts', 'box', 'Main', {});
    const setting = { pinned: theme.id, overrides: { accent: 'gold' } };
    const patched = await server.request(`/api/overlays/${instance.id}`, {
      method: 'PATCH',
      body: { theme: setting },
    });
    expect(patched.status).toBe(200);
    expect(await body(patched)).toMatchObject({ theme: setting });
    const list = await body(await server.request('/api/overlays'));
    expect(list.instances).toEqual([expect.objectContaining({ id: instance.id, theme: setting })]);
    await server.close();
  });

  it('lists an instance without a setting as following the active theme', async () => {
    const server = await setup();
    server.services.overlays.create('alerts', 'box', 'Main', {});
    const list = await body(await server.request('/api/overlays'));
    expect(list.instances).toEqual([
      expect.objectContaining({ theme: { pinned: null, overrides: {} } }),
    ]);
    await server.close();
  });

  it('refuses an override with a bad value', async () => {
    const server = await setup();
    const { instance } = server.services.overlays.create('alerts', 'box', 'Main', {});
    const response = await server.request(`/api/overlays/${instance.id}`, {
      method: 'PATCH',
      body: { theme: { pinned: null, overrides: { accent: 'red;}' } } },
    });
    expect(response.status).toBe(400);
    await server.close();
  });

  it('PATCH with an unknown pinned theme and a new name changes nothing', async () => {
    const server = await setup();
    const { instance } = server.services.overlays.create('alerts', 'box', 'Main', {});
    const response = await server.request(`/api/overlays/${instance.id}`, {
      method: 'PATCH',
      body: { name: 'Renamed', theme: { pinned: 'gone', overrides: {} } },
    });
    expect(response.status).toBe(404);
    expect(server.services.overlays.get(instance.id)?.name).toBe('Main');
    await server.close();
  });

  it('PATCH stores no theme when the instance is gone before the rename', async () => {
    const server = await setup();
    const theme = await createTheme(server, 'A');
    const { overlays, themes } = server.services;
    const { instance } = overlays.create('alerts', 'box', 'Main', {});
    // The instance is revoked between the lookup and the update (a race).
    overlays.update = () => undefined;
    const response = await server.request(`/api/overlays/${instance.id}`, {
      method: 'PATCH',
      body: { name: 'Renamed', theme: { pinned: theme.id, overrides: {} } },
    });
    expect(response.status).toBe(404);
    expect(themes.instance(instance.id)).toEqual({ pinned: null, overrides: {} });
    await server.close();
  });

  it('forgets the theme setting of a revoked instance', async () => {
    const server = await setup();
    const theme = await createTheme(server, 'A');
    const { instance } = server.services.overlays.create('alerts', 'box', 'Main', {});
    server.services.themes.setInstance(instance.id, { pinned: theme.id, overrides: {} });
    await server.request(`/api/overlays/${instance.id}`, { method: 'DELETE' });
    expect(server.services.themes.pinnedBy(theme.id)).toEqual([]);
    await server.close();
  });
});
