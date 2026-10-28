import { createRoute, type OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import type { AppDeps } from '../deps.ts';
import { ApiError } from '../errors.ts';
import { ThemeError, type Theme } from '../themes/theme-store.ts';
import {
  FIXED_TOKENS,
  OwnToken,
  OwnTokenName,
  ThemeName,
  TokenKind,
  TokenValue,
} from '../themes/tokens.ts';
import { requirePermission, requireRole, type AppEnv } from './middleware.ts';
import { SECURITY, errors, json } from './responses.ts';

const VIEW = 'Minimum role: mod.';
const EDIT = 'Mods need the permission Edit themes.';
const themeParams = z.object({ id: z.string().describe('Theme id (`petal`: the built-in theme)') });
const tokenParams = z.object({ name: z.string().describe('Own token name') });

const themeBody = z
  .object({
    id: z.string(),
    name: z.string(),
    builtIn: z.boolean().describe('The built-in theme: read-only'),
    values: z.record(z.string(), z.string()).describe('Every fixed and own token'),
  })
  .meta({ id: 'StreamTheme' });

const ownTokenBody = z
  .object({ name: z.string(), kind: TokenKind, value: z.string() })
  .meta({ id: 'StreamThemeToken' });

const themeListBody = z
  .object({
    activeId: z.string(),
    themes: z
      .array(
        themeBody.extend({
          usedBy: z
            .array(z.object({ id: z.string(), name: z.string() }))
            .describe('Overlay instances that pin the theme'),
        }),
      )
      .describe('The built-in theme first, then by name'),
    ownTokens: z
      .array(ownTokenBody)
      .describe('value: the starting value, also the built-in theme value'),
    fixed: z.array(
      z.object({
        name: z.string(),
        group: z.enum(['colors', 'fonts', 'sizes', 'spacing', 'radius']),
        kind: TokenKind,
      }),
    ),
  })
  .meta({ id: 'StreamThemeList' });

const jsonBody = <S extends z.ZodType>(schema: S) => ({
  required: true,
  content: { 'application/json': { schema } },
});

/** Turns a ThemeError into the API error a panel shows; `names` resolves instance ids. */
export function themeApiError(error: unknown, names: (id: string) => string): unknown {
  if (!(error instanceof ThemeError)) return error;
  switch (error.code) {
    case 'not-found':
      return new ApiError(404, 'not_found', error.message);
    case 'invalid':
      return new ApiError(400, 'validation', error.message);
    case 'in-use':
      return new ApiError(
        409,
        'in_use',
        error.instances.length === 0
          ? error.message
          : `Pinned by: ${error.instances.map(names).join(', ')}`,
      );
    default:
      return new ApiError(409, 'conflict', error.message);
  }
}

const toBody = (theme: Theme) => ({ ...theme, values: { ...theme.values } });

/** `/api/themes...`: stream themes, own tokens and the active theme (writes: Edit themes). */
export function registerThemeRoutes(app: OpenAPIHono<AppEnv>, deps: AppDeps): void {
  const { themes, overlays } = deps;
  const nameOf = (id: string): string => overlays.get(id)?.name ?? id;
  const run = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (error) {
      throw themeApiError(error, nameOf);
    }
  };

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/themes',
      tags: ['themes'],
      summary: 'List stream themes',
      description: `${VIEW} With the own tokens, the fixed tokens and the active theme.`,
      security: SECURITY,
      responses: { 200: json(themeListBody, 'Themes and tokens'), ...errors(401, 403) },
    }),
    (c) => {
      requireRole(c, 'mod');
      return c.json(
        {
          activeId: themes.activeId(),
          themes: themes.list().map((theme) => ({
            ...toBody(theme),
            usedBy: themes.pinnedBy(theme.id).map((id) => ({ id, name: nameOf(id) })),
          })),
          ownTokens: themes.ownTokens(),
          fixed: [...FIXED_TOKENS],
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/themes',
      tags: ['themes'],
      summary: 'Create a stream theme',
      description: `${EDIT} Copies the values of \`from\` (default: the built-in theme). At most 20 themes; names are unique ignoring case.`,
      security: SECURITY,
      request: {
        body: jsonBody(z.object({ name: ThemeName, from: z.string().optional() })),
      },
      responses: {
        201: json(themeBody, 'The new theme'),
        ...errors(400, 401, 403, 404, 409),
      },
    }),
    (c) => {
      requirePermission(c, deps.kernel.permissions, 'core.editThemes');
      const { name, from } = c.req.valid('json');
      return c.json(toBody(run(() => themes.create(name, from))), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/themes/{id}',
      tags: ['themes'],
      summary: 'Rename a stream theme and/or change token values',
      description: `${EDIT} Given values replace those tokens only. The built-in theme answers 409. Open overlays update at once.`,
      security: SECURITY,
      request: {
        params: themeParams,
        body: jsonBody(
          z.object({
            name: ThemeName.optional(),
            values: z.record(z.string(), TokenValue).optional(),
          }),
        ),
      },
      responses: {
        200: json(themeBody, 'The updated theme'),
        ...errors(400, 401, 403, 404, 409),
      },
    }),
    (c) => {
      requirePermission(c, deps.kernel.permissions, 'core.editThemes');
      const { id } = c.req.valid('param');
      const { name, values } = c.req.valid('json');
      const theme = run(() =>
        themes.update(id, {
          ...(name === undefined ? {} : { name }),
          ...(values === undefined ? {} : { values }),
        }),
      );
      return c.json(toBody(theme), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/themes/{id}',
      tags: ['themes'],
      summary: 'Delete a stream theme',
      description: `${EDIT} Answers 409 for the built-in theme, and in_use for the active theme or one an overlay pins.`,
      security: SECURITY,
      request: { params: themeParams },
      responses: { 204: { description: 'Deleted' }, ...errors(401, 403, 404, 409) },
    }),
    (c) => {
      requirePermission(c, deps.kernel.permissions, 'core.editThemes');
      const { id } = c.req.valid('param');
      run(() => {
        themes.remove(id);
      });
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/themes/active',
      tags: ['themes'],
      summary: 'Make a stream theme active',
      description: `${EDIT} Overlays that follow the active theme switch at once.`,
      security: SECURITY,
      request: { body: jsonBody(z.object({ id: z.string() })) },
      responses: { 204: { description: 'Active' }, ...errors(400, 401, 403, 404) },
    }),
    (c) => {
      requirePermission(c, deps.kernel.permissions, 'core.editThemes');
      const { id } = c.req.valid('json');
      run(() => {
        themes.setActive(id);
      });
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/themes/tokens',
      tags: ['themes'],
      summary: 'Add an own token',
      description: `${EDIT} Every theme gets it with \`value\`, which can't be changed later. At most 50.`,
      security: SECURITY,
      request: { body: jsonBody(OwnToken) },
      responses: {
        201: json(ownTokenBody, 'The new token'),
        ...errors(400, 401, 403, 409),
      },
    }),
    (c) => {
      requirePermission(c, deps.kernel.permissions, 'core.editThemes');
      const token = c.req.valid('json');
      run(() => {
        themes.addToken(token);
      });
      return c.json(token, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/themes/tokens/{name}',
      tags: ['themes'],
      summary: 'Rename an own token and/or change its kind',
      description: `${EDIT} A rename carries theme values and overlay overrides along.`,
      security: SECURITY,
      request: {
        params: tokenParams,
        body: jsonBody(z.object({ name: OwnTokenName.optional(), kind: TokenKind.optional() })),
      },
      responses: { 204: { description: 'Changed' }, ...errors(400, 401, 403, 404, 409) },
    }),
    (c) => {
      requirePermission(c, deps.kernel.permissions, 'core.editThemes');
      const { name } = c.req.valid('param');
      const changes = c.req.valid('json');
      run(() => {
        themes.updateToken(name, {
          ...(changes.name === undefined ? {} : { name: changes.name }),
          ...(changes.kind === undefined ? {} : { kind: changes.kind }),
        });
      });
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/themes/tokens/{name}',
      tags: ['themes'],
      summary: 'Remove an own token',
      description: `${EDIT} Drops its theme values and overlay overrides.`,
      security: SECURITY,
      request: { params: tokenParams },
      responses: { 204: { description: 'Removed' }, ...errors(401, 403, 404) },
    }),
    (c) => {
      requirePermission(c, deps.kernel.permissions, 'core.editThemes');
      const { name } = c.req.valid('param');
      run(() => {
        themes.removeToken(name);
      });
      return c.body(null, 204);
    },
  );
}
