import { describe, expect, it } from 'vitest';
import { modUser } from './fixtures.ts';
import { createTestServer } from './helpers.ts';

describe('permissions API', () => {
  it('lists declared permissions for mods and owners', async () => {
    const server = await createTestServer({});
    const response = await server.request('/api/permissions', { as: modUser });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { permissions: unknown[] };
    expect(body.permissions.slice(0, 3)).toEqual([
      {
        name: 'core.editFlows',
        plugin: 'core',
        key: 'editFlows',
        label: 'Edit flows',
        description:
          'Create, change, delete and import flows; switch them on and off; run any flow.',
        dangerous: false,
        group: 'Flows and variables',
        mods: true,
      },
      expect.objectContaining({ name: 'core.editVariables', group: 'Flows and variables' }),
      expect.objectContaining({ name: 'core.editThemes', group: 'Stream themes' }),
    ]);
    await server.close();
  });

  it('lets only owners change a permission, which then applies', async () => {
    const server = await createTestServer({});
    const put = (name: string, as = modUser) =>
      server.request(`/api/permissions/${name}`, { method: 'PUT', as, body: { mods: false } });
    expect((await put('core.editFlows')).status).toBe(403);
    const changed = await server.request('/api/permissions/core.editFlows', {
      method: 'PUT',
      body: { mods: false },
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({ name: 'core.editFlows', mods: false });
    const create = await server.request('/api/flows/variables', {
      method: 'POST',
      as: modUser,
      body: { name: 'x', scope: 'global', type: 'number', default: 0 },
    });
    expect(create.status).toBe(201);
    expect(
      (
        await server.request('/api/permissions/core.nope', {
          method: 'PUT',
          body: { mods: false },
        })
      ).status,
    ).toBe(404);
    await server.close();
  });
});
