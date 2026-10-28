import { createRoute, type OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import type { PermissionView } from '../../permissions.ts';
import type { AppDeps } from '../deps.ts';
import { ApiError } from '../errors.ts';
import { requireRole, type AppEnv } from './middleware.ts';
import { SECURITY, errors, json } from './responses.ts';

const permissionBody = z
  .object({
    name: z.string().describe('Qualified name, e.g. `commands.editCommands`'),
    plugin: z.string(),
    key: z.string(),
    label: z.string(),
    description: z.string(),
    dangerous: z.boolean().describe('Off for mods until an owner turns it on'),
    group: z.string().nullable().describe("The card it is shown in; null: the plugin's card"),
    mods: z.boolean().describe('Granted to mods'),
  })
  .meta({ id: 'Permission' });

const toBody = (view: PermissionView): z.output<typeof permissionBody> => ({
  name: view.name,
  plugin: view.plugin,
  key: view.key,
  label: view.def.label,
  description: view.def.description,
  dangerous: view.def.dangerous === true,
  group: view.def.group ?? null,
  mods: view.mods,
});

/** `/api/permissions...`: what mods may do (read: mods, change: owners). */
export function registerPermissionRoutes(app: OpenAPIHono<AppEnv>, deps: AppDeps): void {
  const { permissions } = deps.kernel;

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/permissions',
      tags: ['permissions'],
      summary: 'What mods may do',
      description:
        'Minimum role: mod. Every permission running plugins declare, the core first. Owners always may everything.',
      security: SECURITY,
      responses: {
        200: json(z.object({ permissions: z.array(permissionBody) }), 'The permissions'),
        ...errors(401, 403),
      },
    }),
    (c) => {
      requireRole(c, 'mod');
      return c.json({ permissions: permissions.list().map(toBody) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/permissions/{name}',
      tags: ['permissions'],
      summary: 'Grant or withhold a permission for mods',
      description: 'Minimum role: owner. Applies to the next call of every mod.',
      security: SECURITY,
      request: {
        params: z.object({ name: z.string().describe('Qualified permission name') }),
        body: {
          required: true,
          content: { 'application/json': { schema: z.object({ mods: z.boolean() }) } },
        },
      },
      responses: { 200: json(permissionBody, 'The permission'), ...errors(400, 401, 403, 404) },
    }),
    (c) => {
      requireRole(c, 'owner');
      const { name } = c.req.valid('param');
      if (permissions.def(name) === undefined) {
        throw new ApiError(404, 'not_found', `Unknown permission "${name}"`);
      }
      permissions.setMods(name, c.req.valid('json').mods);
      const view = permissions.list().find((entry) => entry.name === name);
      if (view === undefined) throw new ApiError(404, 'not_found', `Unknown permission "${name}"`);
      return c.json(toBody(view), 200);
    },
  );
}
