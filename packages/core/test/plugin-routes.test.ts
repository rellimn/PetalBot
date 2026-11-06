import { describe, expect, it } from 'vitest';
import { AccessError, type PanelUser } from '@petalbot/sdk';
import { PluginRouteTable, type RouteRequestAuth } from '../src/plugin-routes.ts';
import { currentPlugin } from '../src/plugin-scope.ts';

const owner: PanelUser = { id: 'u1', name: 'robin', role: 'owner' };
const mod: PanelUser = { id: 'u2', name: 'mia', role: 'mod' };
const asOwner: RouteRequestAuth = { user: owner, sameOrigin: true };
const ok = () => new Response('ok');

function setup() {
  const errors: string[] = [];
  const granted = new Map<string, boolean>([['quotes.editX', true]]);
  const table = new PluginRouteTable({
    onError: (pluginId) => {
      errors.push(pluginId);
    },
    permissions: {
      allows: (role, name) => role === 'owner' || (role === 'mod' && granted.get(name) === true),
      def: (name) => (name === 'quotes.editX' ? { label: 'Edit X', description: 'X.' } : undefined),
    },
  });
  return { table, errors, granted };
}

const request = (path: string, init?: RequestInit) =>
  new Request(`http://bot.test/api/p/quotes${path}`, init);

describe('PluginRouteTable', () => {
  const MiB = 1024 * 1024;
  const post = (size: number) => request('/upload', { method: 'POST', body: 'x'.repeat(size) });
  const echo = async (req: Request) => Response.json({ bytes: (await req.text()).length });

  it("takes bodies up to a route's own limit", async () => {
    const { table } = setup();
    table.register('quotes', 'POST', '/upload', echo, { maxBodyBytes: 2 * MiB });
    const response = await table.dispatch('quotes', post(1.5 * MiB), asOwner);
    expect(response.status).toBe(200);
  });

  it("refuses bodies past a route's limit", async () => {
    const { table } = setup();
    let called = false;
    table.register(
      'quotes',
      'POST',
      '/upload',
      () => {
        called = true;
        return ok();
      },
      { maxBodyBytes: 2 * MiB },
    );
    const response = await table.dispatch('quotes', post(2.5 * MiB), asOwner);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'too_large' } });
    expect(called).toBe(false);
  });

  it('keeps 1 MiB for routes without a limit', async () => {
    const { table } = setup();
    table.register('quotes', 'POST', '/upload', echo);
    expect((await table.dispatch('quotes', post(1.5 * MiB), asOwner)).status).toBe(413);
  });

  it('refuses invalid limits at registration', () => {
    const { table } = setup();
    expect(() => table.register('quotes', 'POST', '/a', ok, { maxBodyBytes: 0 })).toThrow(
      AccessError,
    );
    expect(() => table.register('quotes', 'POST', '/b', ok, { maxBodyBytes: 17 * MiB })).toThrow(
      AccessError,
    );
  });

  it('routes requests with path params and the user', async () => {
    const { table } = setup();
    table.register('quotes', 'GET', '/items/:id', (req, info) =>
      Response.json({ id: info.params.id, user: info.user?.name, path: new URL(req.url).pathname }),
    );
    const response = await table.dispatch('quotes', request('/items/7'), asOwner);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      id: '7',
      user: 'robin',
      path: '/api/p/quotes/items/7',
    });
  });

  it('answers 404 for unknown paths and for plugins without routes', async () => {
    const { table } = setup();
    table.register('quotes', 'GET', '/a', ok);
    expect((await table.dispatch('quotes', request('/b'), asOwner)).status).toBe(404);
    expect((await table.dispatch('other', request('/a'), asOwner)).status).toBe(404);
  });

  it('requires a login and the minimum role unless the route is public', async () => {
    const { table } = setup();
    table.register('quotes', 'GET', '/owner', ok, { role: 'owner' });
    table.register('quotes', 'POST', '/hook', ok, { public: true });
    expect((await table.dispatch('quotes', request('/owner'), { sameOrigin: true })).status).toBe(
      401,
    );
    expect(
      (await table.dispatch('quotes', request('/owner'), { user: mod, sameOrigin: true })).status,
    ).toBe(403);
    expect((await table.dispatch('quotes', request('/owner'), asOwner)).status).toBe(200);
    const hook = await table.dispatch('quotes', request('/hook', { method: 'POST' }), {
      sameOrigin: false,
    });
    expect(hook.status).toBe(200);
  });

  it('rejects cross-origin state-changing requests to authenticated routes', async () => {
    const { table } = setup();
    table.register('quotes', 'POST', '/save', ok);
    const crossOrigin = await table.dispatch('quotes', request('/save', { method: 'POST' }), {
      user: owner,
      sameOrigin: false,
    });
    expect(crossOrigin.status).toBe(403);
    const sameOrigin = await table.dispatch(
      'quotes',
      request('/save', { method: 'POST' }),
      asOwner,
    );
    expect(sameOrigin.status).toBe(200);
  });

  it('runs handlers in the plugin scope and turns failures into a bare 500', async () => {
    const { table, errors } = setup();
    let scope: string | undefined;
    table.register('quotes', 'GET', '/who', () => {
      scope = currentPlugin();
      return ok();
    });
    table.register('quotes', 'GET', '/boom', () => {
      throw new Error('secret detail');
    });
    table.register('quotes', 'GET', '/wrong', () => 'text' as unknown as Response);
    await table.dispatch('quotes', request('/who'), asOwner);
    expect(scope).toBe('quotes');
    for (const path of ['/boom', '/wrong']) {
      const response = await table.dispatch('quotes', request(path), asOwner);
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({
        error: { code: 'internal', message: 'Internal error' },
      });
    }
    expect(errors).toEqual(['quotes', 'quotes']);
  });

  it('removes routes when disposed', async () => {
    const { table } = setup();
    const dispose = table.register('quotes', 'GET', '/a', ok);
    dispose();
    expect(table.has('quotes')).toBe(false);
    expect((await table.dispatch('quotes', request('/a'), asOwner)).status).toBe(404);
  });

  it('rejects unsupported methods, bad paths and duplicates', () => {
    const { table } = setup();
    table.register('quotes', 'GET', '/a', ok);
    expect(() => table.register('quotes', 'TRACE', '/x', ok)).toThrow(AccessError);
    expect(() => table.register('quotes', 'GET', 'no-slash', ok)).toThrow(AccessError);
    expect(() => table.register('quotes', 'GET', '/a', ok)).toThrow(AccessError);
  });

  it('requires the permission from mods, never from owners', async () => {
    const { table, granted } = setup();
    table.register('quotes', 'GET', '/x', ok, { permission: 'editX' });
    const asMod: RouteRequestAuth = { user: mod, sameOrigin: true };
    expect((await table.dispatch('quotes', request('/x'), asMod)).status).toBe(200);
    granted.set('quotes.editX', false);
    const refused = await table.dispatch('quotes', request('/x'), asMod);
    expect(refused.status).toBe(403);
    await expect(refused.json()).resolves.toEqual({
      error: { code: 'forbidden', message: 'Not allowed for mods: Edit X' },
    });
    expect((await table.dispatch('quotes', request('/x'), asOwner)).status).toBe(200);
  });

  it('rejects undeclared permissions and permissions on public routes', () => {
    const { table } = setup();
    expect(() => table.register('quotes', 'GET', '/a', ok, { permission: 'nope' })).toThrow(
      /permission "nope" is not declared by "quotes"/,
    );
    expect(() =>
      table.register('quotes', 'GET', '/b', ok, { public: true, permission: 'editX' }),
    ).toThrow(/public routes take no permission/);
  });
});
