import { createRoute, type OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { monotonicFactory } from 'ulid';
import { z } from 'zod';
import {
  ExportFile,
  Flow,
  Trigger,
  Variable,
  choiceRpcs,
  normalizeFlow,
  parseTemplate,
  templateWithIds,
  referencesOf,
  renderTemplate,
  rewriteReferences,
  upgradeExportFile,
  walkBlocks,
  type ChoiceOption,
  type FlowContext,
  type PathExpr,
  type Problem,
  type Reference,
  type Resolved,
  type FlowType,
} from '@petalbot/flows';
import { ValidationError, type Actor } from '@petalbot/sdk';
import { FlowRunError } from '../../flows/engine.ts';
import { firstFlowError } from '../../flows/run-checks.ts';
import { matchesFilter } from '../../flows/triggers.ts';
import { renderOptions, resolvePath } from '../../flows/resolve.ts';
import type { VariableValue } from '../../flows/variable-store.ts';
import type { AppDeps } from '../deps.ts';
import { ApiError } from '../errors.ts';
import type { Session } from '../auth/session-store.ts';
import { requirePermission, requireRole, type AppEnv } from './middleware.ts';
import { SECURITY, errors, json } from './responses.ts';

const VIEW = 'Minimum role: mod.';
const EDIT = 'Mods need the permission Edit flows.';
const EDIT_VARIABLES = 'Mods need the permission Edit variables.';
const OWNER = 'Minimum role: owner.';

const flowParams = z.object({ id: z.string().describe('Flow id (ULID)') });
const runParams = z.object({ runId: z.string().describe('Run id (ULID)') });
const variableParams = z.object({ id: z.string().describe('Variable id (ULID)') });
/** Flows are recursive: the body is checked against the stored-flow schema of @petalbot/flows. */
const looseObject = z.record(z.string(), z.unknown());
const anyJson = z.unknown();
const problemSchema = z.object({
  blockId: z.string().optional(),
  field: z.string().optional(),
  message: z.string(),
  severity: z.enum(['error', 'warning']),
});
const runSummarySchema = z.object({
  id: z.string(),
  flowId: z.string(),
  status: z.enum(['running', 'done', 'outcome', 'error', 'unfinished']),
  test: z.boolean(),
  startedAt: z.number(),
  finishedAt: z.number().optional(),
  summary: z.string(),
  actor: z.string(),
});
const updatedAt = z.number().describe('When the flow was last saved (ms); drafts compare it');
const modsMayUse = z.boolean().describe('The owner lets mods use it from dashboard widgets');
const modsBody = z.object({ modsMayUse });
const flowBody = z.object({
  flow: looseObject.describe('The stored flow (schema version 2)'),
  enabled: z.boolean(),
  modsMayUse,
  attention: z.string().nullable().describe('Why the core switched the flow off'),
  problems: z.array(problemSchema),
});
const savedBody = z.object({ flow: looseObject, problems: z.array(problemSchema), updatedAt });
const referenceSchema = z.object({
  kind: z.enum(['block', 'trigger', 'subflow', 'variable', 'choice']),
  key: z.string(),
  label: z.string(),
  where: z.array(z.string()),
});
const listBody = z.object({
  flows: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['flow', 'subflow']),
      name: z.string(),
      enabled: z.boolean(),
      attention: z.string().nullable(),
      modsMayUse,
      triggers: z.array(looseObject).describe('What starts the flow (empty for subflows)'),
      lastRun: runSummarySchema.optional(),
      runsToday: z.number(),
      skippedToday: z.number().describe('Events a trigger\'s "Only when" skipped today'),
      usedBy: z.array(z.string()).describe('Flows calling this subflow'),
      inputs: z.array(looseObject).describe("A subflow's inputs (empty for flows)"),
      outputs: z.array(looseObject).describe("A subflow's outputs (empty for flows)"),
      problems: z.array(problemSchema),
    }),
  ),
  variables: z.array(
    looseObject.and(
      z.object({
        usedBy: z.array(z.string()).describe('Flows using the variable'),
        usedByPlugins: z
          .array(z.string())
          .describe('What plugins use it, like a command (`!deaths`)'),
        modsMayUse,
      }),
    ),
  ),
});
const viewerRef = z.object({
  platform: z.string().min(1),
  userId: z.string().min(1),
  displayName: z.string().optional(),
});

const jsonBody = <S extends z.ZodType>(schema: S) => ({
  required: true,
  content: { 'application/json': { schema } },
});

function parse<S extends z.ZodType>(schema: S, value: unknown, what: string): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError(what, result.error.issues);
  return result.data;
}

/** Stored values are readonly JSON; the response types want mutable JSON. Same data. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- names the response type at the call
function wire<T>(value: unknown): T {
  return value as T;
}

const errorsOf = (problems: readonly Problem[]) => problems.filter((p) => p.severity === 'error');

export function registerFlowRoutes(app: OpenAPIHono<AppEnv>, deps: AppDeps): void {
  const { engine, flows, variables, runs, settings, pluginUses } = deps.flows;
  const { permissions } = deps.kernel;
  const ulid = monotonicFactory();

  const requireEdit = (c: Context<AppEnv>): Session =>
    requirePermission(c, permissions, 'core.editFlows');
  const requireEditVariables = (c: Context<AppEnv>): Session =>
    requirePermission(c, permissions, 'core.editVariables');
  const actorOf = (session: Session): Actor => ({ kind: 'user', user: session.user });

  const context = (choices?: FlowContext['choices']): FlowContext => ({
    catalog: engine.catalog(),
    flows: flows.list().map((stored) => stored.flow),
    variables: variables.list(),
    ...(choices === undefined ? {} : { choices }),
  });

  /**
   * The options of the choice lists the values in `used` (flows being saved) take; lists that
   * can't be read are left out.
   */
  const loadChoices = async (
    session: Session,
    used: readonly unknown[],
  ): Promise<Map<string, ChoiceOption[]>> => {
    const loaded = await Promise.all(
      choiceRpcs(engine.catalog(), used).map(async (rpc) => {
        try {
          const list = await deps.kernel.callAsCore(rpc, undefined, {
            actor: actorOf(session),
            via: { kind: 'flow', flowId: 'editor', name: 'Flow editor', runId: 'editor' },
          });
          if (!Array.isArray(list)) return undefined;
          const options = (list as { value?: unknown; label?: unknown }[]).map((item) => ({
            value: String(item.value),
            label: String(item.label ?? item.value),
          }));
          return [rpc, options] as const;
        } catch {
          return undefined;
        }
      }),
    );
    return new Map(loaded.filter((entry) => entry !== undefined));
  };

  const findFlow = (id: string) => {
    const stored = flows.get(id);
    if (stored === undefined) throw new ApiError(404, 'not_found', `Unknown flow "${id}"`);
    return stored;
  };
  const findVariable = (id: string) => {
    const variable = variables.get(id);
    if (variable === undefined) throw new ApiError(404, 'not_found', `Unknown variable "${id}"`);
    return variable;
  };

  /** Flows calling `subflowId`. */
  const callersOf = (subflowId: string): string[] =>
    flows
      .list()
      .filter((stored) => {
        const calls: string[] = [];
        walkBlocks(stored.flow.blocks, (block) => {
          if (block.type === 'runSubflow' && block.subflow === subflowId) calls.push(block.id);
        });
        return calls.length > 0;
      })
      .map((stored) => stored.flow.id);

  /** Flows using `variableId` (as trigger, in a block or in an expression). */
  const usersOf = (variableId: string): string[] => {
    const catalog = engine.catalog();
    return flows
      .list()
      .filter((stored) =>
        referencesOf(stored.flow, catalog).some((ref) => ref.key === `variable:${variableId}`),
      )
      .map((stored) => stored.flow.id);
  };

  const save = (flow: Flow, choices?: FlowContext['choices']) => {
    const { flow: normalized, problems } = normalizeFlow(flow, context(choices));
    const stored = flows.save(normalized);
    if (stored.enabled && errorsOf(problems).length > 0) {
      flows.setEnabled(normalized.id, false, 'Saved with problems');
    }
    return { flow: normalized, problems, updatedAt: stored.updatedAt };
  };

  const startOfToday = () => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  };

  // --- catalog, list, settings (static paths before /api/flows/{id}) ---

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/flows/catalog',
      tags: ['flows'],
      summary: 'The blocks plugins offer to flows',
      description: `${VIEW} Triggers, steps and values with their flow types; also those of stopped plugins.`,
      security: SECURITY,
      responses: { 200: json(looseObject, 'The catalog'), ...errors(401, 403) },
    }),
    (c) => {
      requireRole(c, 'mod');
      return c.json(engine.catalog() as unknown as Record<string, unknown>, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/flows',
      tags: ['flows'],
      summary: 'List flows, subflows and variables',
      description: VIEW,
      security: SECURITY,
      responses: {
        200: json(listBody, 'Flows and variables'),
        ...errors(401, 403),
      },
    }),
    (c) => {
      requireRole(c, 'mod');
      const ctx = context();
      const today = startOfToday();
      const list = flows.list().map((stored) => {
        const last = runs.last(stored.flow.id);
        return {
          id: stored.flow.id,
          kind: stored.flow.kind,
          name: stored.flow.name,
          enabled: stored.enabled,
          attention: stored.attention,
          modsMayUse: stored.modsMayUse,
          triggers: stored.flow.triggers,
          ...(last ? { lastRun: last } : {}),
          runsToday: runs.countSince(stored.flow.id, today),
          skippedToday: engine.skippedToday(stored.flow.id),
          usedBy: stored.flow.kind === 'subflow' ? callersOf(stored.flow.id) : [],
          inputs: stored.flow.inputs,
          outputs: stored.flow.outputs,
          problems: normalizeFlow(stored.flow, ctx).problems,
        };
      });
      return c.json(
        wire<z.input<typeof listBody>>({
          flows: list,
          variables: variables.list().map((variable) => ({
            ...variable,
            usedBy: usersOf(variable.id),
            usedByPlugins: pluginUses.usesOf(variable.id),
            modsMayUse: variables.modsMayUse(variable.id),
          })),
        }),
        200,
      );
    },
  );

  // --- variables ---

  const variableInput = z.object({
    name: z.string(),
    scope: z.enum(['global', 'viewer']),
    type: z.enum(['number', 'text', 'yesno']),
    default: z.union([z.number(), z.string(), z.boolean()]),
    resetOnLive: z.boolean().optional(),
  });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/flows/variables',
      tags: ['flows'],
      summary: 'List variables',
      description: VIEW,
      security: SECURITY,
      responses: {
        200: json(z.object({ variables: z.array(looseObject) }), 'Variables'),
        ...errors(401, 403),
      },
    }),
    (c) => {
      requireRole(c, 'mod');
      return c.json(
        {
          variables: variables
            .list()
            .map((variable) => ({ ...variable, modsMayUse: variables.modsMayUse(variable.id) })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/flows/variables',
      tags: ['flows'],
      summary: 'Create a variable',
      description: EDIT_VARIABLES,
      security: SECURITY,
      request: { body: jsonBody(variableInput) },
      responses: {
        201: json(z.object({ variable: looseObject }), 'The variable'),
        ...errors(400, 401, 403, 409),
      },
    }),
    (c) => {
      requireEditVariables(c);
      const variable = parse(Variable, { ...c.req.valid('json'), id: ulid() }, 'variable');
      if (variables.list().some((v) => v.name === variable.name)) {
        throw new ApiError(409, 'conflict', `A variable "${variable.name}" exists already`);
      }
      variables.save(variable);
      engine.notifyChanged();
      return c.json({ variable: variable }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/flows/variables/{id}',
      tags: ['flows'],
      summary: 'Change a variable',
      description: `${EDIT_VARIABLES} A changed type or scope drops the stored values.`,
      security: SECURITY,
      request: { params: variableParams, body: jsonBody(variableInput) },
      responses: {
        200: json(z.object({ variable: looseObject }), 'The variable'),
        ...errors(400, 401, 403, 404, 409),
      },
    }),
    (c) => {
      requireEditVariables(c);
      const { id } = c.req.valid('param');
      findVariable(id);
      const variable = parse(Variable, { ...c.req.valid('json'), id }, 'variable');
      if (variables.list().some((v) => v.name === variable.name && v.id !== id)) {
        throw new ApiError(409, 'conflict', `A variable "${variable.name}" exists already`);
      }
      variables.save(variable);
      engine.notifyChanged();
      return c.json({ variable: variable }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/flows/variables/{id}',
      tags: ['flows'],
      summary: 'Delete a variable and its values',
      description: `${EDIT_VARIABLES} Answers 409 in_use while a flow or a plugin (a command) uses it.`,
      security: SECURITY,
      request: { params: variableParams },
      responses: { 204: { description: 'Deleted' }, ...errors(401, 403, 404, 409) },
    }),
    (c) => {
      requireEditVariables(c);
      const { id } = c.req.valid('param');
      findVariable(id);
      const users = usersOf(id);
      if (users.length > 0)
        throw new ApiError(
          409,
          'in_use',
          `Used by ${String(users.length)} flow(s): ${users.join(', ')}`,
        );
      const plugins = pluginUses.usesOf(id);
      if (plugins.length > 0) throw new ApiError(409, 'in_use', `Used by ${plugins.join(', ')}`);
      variables.delete(id);
      engine.notifyChanged();
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/flows/variables/{id}/values',
      tags: ['flows'],
      summary: "A variable's value, or its values by viewer",
      description: VIEW,
      security: SECURITY,
      request: {
        params: variableParams,
        query: z.object({
          search: z.string().max(100).optional().describe('Part of a display name'),
          offset: z.coerce.number().int().min(0).optional(),
          sort: z
            .enum(['viewer', 'value'])
            .optional()
            .describe('By display name (default) or by value in the variable type'),
          dir: z
            .enum(['asc', 'desc'])
            .optional()
            .describe('Default: numbers highest first, the rest A-Z'),
        }),
      },
      responses: {
        200: json(
          z.object({
            scope: z.enum(['global', 'viewer']),
            value: anyJson.optional(),
            values: z
              .array(
                z.object({
                  platform: z.string(),
                  userId: z.string(),
                  displayName: z.string(),
                  value: anyJson,
                }),
              )
              .optional(),
          }),
          'Values (50 per page)',
        ),
        ...errors(400, 401, 403, 404),
      },
    }),
    (c) => {
      requireRole(c, 'mod');
      const { id } = c.req.valid('param');
      const variable = findVariable(id);
      if (variable.scope === 'global')
        return c.json({ scope: 'global' as const, value: variables.read(id) }, 200);
      const { search, offset, sort, dir } = c.req.valid('query');
      return c.json(
        {
          scope: 'viewer' as const,
          values: variables.values(id, {
            ...(search ? { search } : {}),
            limit: 50,
            offset: offset ?? 0,
            ...(sort ? { sort } : {}),
            ...(dir ? { dir } : {}),
          }),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/flows/variables/{id}/value',
      tags: ['flows'],
      summary: 'Set a value',
      description: `${EDIT_VARIABLES} Per-viewer variables need the viewer.`,
      security: SECURITY,
      request: {
        params: variableParams,
        body: jsonBody(
          z.object({
            value: z.union([z.number(), z.string(), z.boolean()]),
            viewer: viewerRef.optional(),
          }),
        ),
      },
      responses: {
        200: json(z.object({ value: anyJson }), 'The new value'),
        ...errors(400, 401, 403, 404),
      },
    }),
    (c) => {
      requireEditVariables(c);
      const { id } = c.req.valid('param');
      const variable = findVariable(id);
      const { value, viewer } = c.req.valid('json');
      const expected = { number: 'number', text: 'string', yesno: 'boolean' }[variable.type];
      if (typeof value !== expected) {
        throw new ValidationError('value', [
          { code: 'custom', path: ['value'], message: `Expected ${variable.type}`, input: value },
        ]);
      }
      if ((variable.scope === 'viewer') !== (viewer !== undefined)) {
        throw new ValidationError('value', [
          {
            code: 'custom',
            path: ['viewer'],
            message: variable.scope === 'viewer' ? 'Name the viewer' : 'This variable is global',
            input: viewer,
          },
        ]);
      }
      const key = viewer && {
        platform: viewer.platform,
        id: viewer.userId,
        ...(viewer.displayName ? { displayName: viewer.displayName } : {}),
      };
      const written: VariableValue = variables.write(id, value, key);
      engine.notifyChanged();
      return c.json({ value: written }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/flows/variables/{id}/mods',
      tags: ['flows'],
      summary: 'Let mods change a variable from widgets',
      description: `${OWNER} Kept outside the variable's definition: not exported or imported.`,
      security: SECURITY,
      request: { params: variableParams, body: jsonBody(modsBody) },
      responses: { 200: json(modsBody, 'The switch'), ...errors(400, 401, 403, 404) },
    }),
    (c) => {
      requireRole(c, 'owner');
      const { id } = c.req.valid('param');
      findVariable(id);
      variables.setModsMayUse(id, c.req.valid('json').modsMayUse);
      engine.notifyChanged();
      return c.json({ modsMayUse: variables.modsMayUse(id) }, 200);
    },
  );

  // --- preview, export, import ---

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/flows/preview',
      tags: ['flows'],
      summary: 'Render a template with sample values',
      description: `${VIEW} Plugin values are read through their queries; nothing changes.`,
      security: SECURITY,
      request: {
        body: jsonBody(
          z.object({
            template: z.string().max(2000),
            samples: z
              .record(z.string(), z.unknown())
              .describe('Root values, e.g. { user: {...}, raid: {...} }'),
            types: z
              .record(z.string(), z.looseObject({ kind: z.string() }))
              .optional()
              .describe(
                'Flow types of the roots, e.g. { t: { kind: "time" } }: times show as times',
              ),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            text: z.string(),
            warnings: z.array(z.string()),
            errors: z.array(z.object({ message: z.string(), start: z.number(), end: z.number() })),
          }),
          'The rendered text',
        ),
        ...errors(400, 401, 403),
      },
    }),
    async (c) => {
      const session = requireRole(c, 'mod');
      const body = c.req.valid('json');
      const { samples, types = {} } = body;
      // The editor sends what people typed: variables by name.
      const template = templateWithIds(body.template, variables.list());
      const parsed = parseTemplate(template);
      if (!parsed.ok) return c.json({ text: '', warnings: [], errors: [...parsed.errors] }, 200);
      const catalog = engine.catalog();
      const roots = new Map(Object.entries(samples));
      const actor = actorOf(session);
      const via = { kind: 'flow' as const, flowId: 'preview', name: 'Preview', runId: 'preview' };
      const scope = {
        catalog,
        roots,
        // Loosely checked: the types only decide how values show.
        rootTypes: {
          types: new Map(Object.entries(types) as [string, FlowType][]),
          optional: new Set<string>(),
        },
        steps: new Map<string, Record<string, unknown>>(),
        variables,
        call: (name: string, input: unknown) => deps.kernel.callAsCore(name, input, { actor, via }),
        timeZone: settings.timeZone(),
      };
      const cache = new Map<string, Promise<Resolved>>();
      const values = new Map<PathExpr, Resolved>();
      for (const part of parsed.template.parts) {
        if (typeof part === 'string' || part.kind !== 'path') continue;
        const [root, member] = part.path;
        const known =
          root !== undefined &&
          (roots.has(root) ||
            root === 'steps' ||
            root === 'vars' ||
            catalog.values.some((v) => v.plugin === root && v.member === member));
        // An unknown root has no sample: it renders as missing, like in a run without it.
        values.set(
          part,
          known ? await resolvePath(part, scope, cache) : { ok: false, missing: true },
        );
      }
      const rendered = renderTemplate(
        parsed.template,
        (expr) => values.get(expr) ?? { ok: false, missing: true },
        renderOptions(scope),
      );
      const warnings =
        rendered.failed === undefined ? rendered.warnings : [...rendered.warnings, rendered.failed];
      return c.json({ text: rendered.text, warnings: [...warnings], errors: [] }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/flows/export',
      tags: ['flows'],
      summary: 'Export flows and variables as a file',
      description: `${VIEW} Subflows and variables the flows use are included.`,
      security: SECURITY,
      request: {
        body: jsonBody(z.object({ flows: z.array(z.string()), variables: z.array(z.string()) })),
      },
      responses: { 200: json(looseObject, 'The export file'), ...errors(400, 401, 403, 404) },
    }),
    (c) => {
      requireRole(c, 'mod');
      const body = c.req.valid('json');
      const catalog = engine.catalog();
      const flowIds = new Set<string>();
      const variableIds = new Set(body.variables.map((id) => findVariable(id).id));
      const add = (id: string) => {
        if (flowIds.has(id)) return;
        const stored = findFlow(id);
        flowIds.add(id);
        for (const ref of referencesOf(stored.flow, catalog)) {
          if (ref.kind === 'subflow' && flows.get(ref.key.slice('subflow:'.length)))
            add(ref.key.slice('subflow:'.length));
          if (ref.kind === 'variable' && variables.get(ref.key.slice('variable:'.length))) {
            variableIds.add(ref.key.slice('variable:'.length));
          }
        }
      };
      for (const id of body.flows) add(id);
      const file: ExportFile = {
        format: 'petalbot-flows',
        version: 2,
        flows: [...flowIds].map((id) => findFlow(id).flow),
        variables: [...variableIds].map((id) => findVariable(id)),
      };
      return c.json(file as unknown as Record<string, unknown>, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/flows/import',
      tags: ['flows'],
      summary: 'Import flows and variables from a file',
      description: `${EDIT} Answers { missing } while references don't resolve; post again with bindings (reference key -> replacement). Imported flows are switched off; taken ids are replaced.`,
      security: SECURITY,
      request: {
        body: jsonBody(
          z.object({ file: looseObject, bindings: z.record(z.string(), z.string()).optional() }),
        ),
      },
      responses: {
        200: json(
          z.union([
            z.object({ missing: z.array(referenceSchema) }),
            z.object({
              created: z.object({ flows: z.array(z.string()), variables: z.array(z.string()) }),
            }),
          ]),
          'Missing references, or what was created',
        ),
        ...errors(400, 401, 403),
      },
    }),
    async (c) => {
      const session = requireEdit(c);
      const body = c.req.valid('json');
      const file = parse(ExportFile, upgradeExportFile(body.file), 'import file');
      const bindings = body.bindings ?? {};
      const catalog = engine.catalog();
      const fileFlows = new Set(file.flows.map((f) => f.id));
      const fileVariables = new Set(file.variables.map((v) => v.id));
      const bound = file.flows.map((f) => rewriteReferences(f, bindings, catalog));
      const choices = new Map<string, Promise<readonly string[] | undefined>>();
      const choiceValues = (rpc: string) => {
        let pending = choices.get(rpc);
        if (pending === undefined) {
          pending = deps.kernel
            .callAsCore(rpc, undefined, {
              actor: actorOf(session),
              via: { kind: 'flow', flowId: 'import', name: 'Import', runId: 'import' },
            })
            .then(
              (list) =>
                Array.isArray(list)
                  ? list.map((item: { value?: unknown }) => String(item.value))
                  : undefined,
              () => undefined,
            );
          choices.set(rpc, pending);
        }
        return pending;
      };
      const isKnown = async (ref: Reference): Promise<boolean> => {
        const rest = ref.key.slice(ref.key.indexOf(':') + 1);
        switch (ref.kind) {
          case 'block':
            return catalog.steps.some((step) => step.id === rest);
          case 'trigger':
            return catalog.triggers.some((trigger) => trigger.id === rest);
          case 'subflow':
            return fileFlows.has(rest) || flows.get(rest)?.flow.kind === 'subflow';
          case 'variable':
            return fileVariables.has(rest) || variables.get(rest) !== undefined;
          case 'choice': {
            const colon = rest.lastIndexOf(':');
            // Checked against the plugin's list; a list that can't be read counts as found.
            const known = await choiceValues(rest.slice(0, colon));
            return known === undefined || known.includes(rest.slice(colon + 1));
          }
        }
      };
      const missing = new Map<string, Reference>();
      for (const flow of bound) {
        for (const ref of referencesOf(flow, catalog)) {
          const found = await isKnown(ref);
          if (!found && !missing.has(ref.key)) missing.set(ref.key, ref);
        }
      }
      if (missing.size > 0)
        return c.json(
          { missing: [...missing.values()].map((ref) => ({ ...ref, where: [...ref.where] })) },
          200,
        );
      // Keep ids unless taken; references follow the new ids.
      const renames: Record<string, string> = {};
      const variableIds = file.variables.map((variable) => {
        const next = variables.get(variable.id) === undefined ? variable.id : ulid();
        if (next !== variable.id) renames[`variable:${variable.id}`] = next;
        return next;
      });
      const flowIds = file.flows.map((flow) => {
        const next = flows.get(flow.id) === undefined ? flow.id : ulid();
        if (next !== flow.id) renames[`subflow:${flow.id}`] = next;
        return next;
      });
      file.variables.forEach((variable, index) => {
        const id = variableIds[index] ?? variable.id;
        const name = variables.list().some((v) => v.name === variable.name && v.id !== id)
          ? `${variable.name}${id.slice(-4)}`
          : variable.name;
        variables.save({ ...variable, id, name });
      });
      const loaded = await loadChoices(session, bound);
      bound.forEach((flow, index) => {
        const id = flowIds[index] ?? flow.id;
        const renamed = rewriteReferences({ ...flow, id }, renames, catalog);
        save(renamed, loaded);
        flows.setEnabled(id, false, null);
      });
      engine.notifyChanged();
      return c.json({ created: { flows: flowIds, variables: variableIds } }, 200);
    },
  );

  // --- runs ---

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/flows/runs/{runId}',
      tags: ['flows'],
      summary: 'One run with its trace',
      description: VIEW,
      security: SECURITY,
      request: { params: runParams },
      responses: {
        200: json(runSummarySchema.extend({ record: anyJson }), 'The run'),
        ...errors(401, 403, 404),
      },
    }),
    (c) => {
      requireRole(c, 'mod');
      const run = runs.get(c.req.valid('param').runId);
      if (run === undefined) throw new ApiError(404, 'not_found', 'Unknown run');
      return c.json(run, 200);
    },
  );

  // --- one flow ---

  const flowInput = looseObject.describe(
    'A flow without id and schemaVersion (see @petalbot/flows)',
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/flows',
      tags: ['flows'],
      summary: 'Create a flow or subflow',
      description: `${EDIT} Created switched off. Step names in templates become ids; problems are listed.`,
      security: SECURITY,
      request: { body: jsonBody(flowInput) },
      responses: { 201: json(savedBody, 'The stored flow'), ...errors(400, 401, 403) },
    }),
    async (c) => {
      const session = requireEdit(c);
      const flow = parse(
        Flow,
        { inputs: [], outputs: [], ...c.req.valid('json'), schemaVersion: 2, id: ulid() },
        'flow',
      );
      const saved = save(flow, await loadChoices(session, [flow]));
      return c.json(saved as unknown as z.input<typeof savedBody>, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/flows/{id}',
      tags: ['flows'],
      summary: 'One flow',
      description: VIEW,
      security: SECURITY,
      request: { params: flowParams },
      responses: { 200: json(flowBody, 'The flow'), ...errors(401, 403, 404) },
    }),
    (c) => {
      requireRole(c, 'mod');
      const stored = findFlow(c.req.valid('param').id);
      return c.json(
        wire<z.input<typeof flowBody>>({
          flow: stored.flow,
          enabled: stored.enabled,
          attention: stored.attention,
          modsMayUse: stored.modsMayUse,
          problems: normalizeFlow(stored.flow, context()).problems,
          updatedAt: stored.updatedAt,
        }),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/flows/{id}',
      tags: ['flows'],
      summary: 'Save a flow',
      description: `${EDIT} Runs in progress keep the version they started with. A switched-on flow saved with errors is switched off.`,
      security: SECURITY,
      request: { params: flowParams, body: jsonBody(looseObject) },
      responses: { 200: json(savedBody, 'The stored flow'), ...errors(400, 401, 403, 404) },
    }),
    async (c) => {
      const session = requireEdit(c);
      const { id } = c.req.valid('param');
      const stored = findFlow(id);
      const flow = parse(Flow, { ...c.req.valid('json'), id }, 'flow');
      if (flow.kind !== stored.flow.kind) {
        throw new ValidationError('flow', [
          {
            code: 'custom',
            path: ['kind'],
            message: 'A flow stays a flow, a subflow a subflow',
            input: flow.kind,
          },
        ]);
      }
      const saved = save(flow, await loadChoices(session, [flow]));
      return c.json(saved as unknown as z.input<typeof savedBody>, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/flows/{id}',
      tags: ['flows'],
      summary: 'Delete a flow and its runs',
      description: `${EDIT} A subflow that flows call answers 409 in_use.`,
      security: SECURITY,
      request: { params: flowParams },
      responses: { 204: { description: 'Deleted' }, ...errors(401, 403, 404, 409) },
    }),
    (c) => {
      requireEdit(c);
      const { id } = c.req.valid('param');
      findFlow(id);
      const callers = callersOf(id);
      if (callers.length > 0)
        throw new ApiError(
          409,
          'in_use',
          `Used by ${String(callers.length)} flow(s): ${callers.join(', ')}`,
        );
      flows.delete(id);
      runs.deleteFlow(id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/flows/{id}/mods',
      tags: ['flows'],
      summary: 'Let mods run a flow from widgets',
      description: `${OWNER} Kept outside the flow's definition: not exported or imported.`,
      security: SECURITY,
      request: { params: flowParams, body: jsonBody(modsBody) },
      responses: { 200: json(modsBody, 'The switch'), ...errors(400, 401, 403, 404) },
    }),
    (c) => {
      requireRole(c, 'owner');
      const { id } = c.req.valid('param');
      findFlow(id);
      flows.setModsMayUse(id, c.req.valid('json').modsMayUse);
      return c.json({ modsMayUse: findFlow(id).modsMayUse }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/flows/{id}/enabled',
      tags: ['flows'],
      summary: 'Switch a flow on or off',
      description: `${EDIT} Switching on answers 409 invalid_flow while the flow has errors or no longer fits the plugins.`,
      security: SECURITY,
      request: { params: flowParams, body: jsonBody(z.object({ enabled: z.boolean() })) },
      responses: { 200: json(flowBody, 'The flow'), ...errors(400, 401, 403, 404, 409) },
    }),
    (c) => {
      requireEdit(c);
      const { id } = c.req.valid('param');
      const stored = findFlow(id);
      const { enabled } = c.req.valid('json');
      const problems = normalizeFlow(stored.flow, context()).problems;
      if (enabled) {
        const first = errorsOf(problems)[0];
        if (first !== undefined) {
          throw new ApiError(
            409,
            'invalid_flow',
            `Fix the flow first: ${first.message} (${String(errorsOf(problems).length)} problem(s))`,
          );
        }
        const attention = engine.attention(stored.flow);
        if (attention !== undefined) throw new ApiError(409, 'invalid_flow', attention);
      }
      flows.setEnabled(id, enabled, null);
      const after = findFlow(id);
      return c.json(
        wire<z.input<typeof flowBody>>({
          flow: after.flow,
          enabled: after.enabled,
          attention: after.attention,
          modsMayUse: after.modsMayUse,
          problems,
          updatedAt: after.updatedAt,
        }),
        200,
      );
    },
  );

  const runStarted = json(z.object({ runId: z.string() }), 'The run started');
  const testStarted = json(
    z.object({
      runId: z.string(),
      wouldSkip: z
        .string()
        .optional()
        .describe('The "Only when" check a real event with these values would fail'),
    }),
    'The test run started',
  );

  const refuseBroken = (id: string) => {
    const first = firstFlowError(findFlow(id).flow, context());
    if (first !== undefined)
      throw new ApiError(409, 'invalid_flow', `Fix the flow first: ${first}`);
  };

  const startRun = (start: () => { runId: string }) => {
    try {
      return start();
    } catch (error) {
      if (error instanceof FlowRunError) throw new ApiError(409, 'conflict', error.message);
      throw error;
    }
  };

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/flows/{id}/run',
      tags: ['flows'],
      summary: 'Run a manual flow',
      description: `${EDIT} Only flows started "Manually"; the panel user is the actor.`,
      security: SECURITY,
      request: { params: flowParams },
      responses: { 200: runStarted, ...errors(401, 403, 404, 409) },
    }),
    (c) => {
      const session = requireEdit(c);
      const { id } = c.req.valid('param');
      refuseBroken(id);
      return c.json(
        startRun(() => engine.runManually(id, actorOf(session))),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/flows/{id}/test',
      tags: ['flows'],
      summary: 'Test run a flow, a draft of it, or a subflow',
      description: `${EDIT} Runs for real (messages are sent); the run is marked test. With \`flow\` the draft is tested (checked like a save, never stored); otherwise the stored version. \`entry\` picks the trigger (from 1). Filter values are fixed by the trigger; "Only when" doesn't stop a test. A subflow's values are its inputs.`,
      security: SECURITY,
      request: {
        params: flowParams,
        body: jsonBody(
          z.object({
            values: z.unknown().optional(),
            entry: z.number().int().min(1).optional().describe('The trigger to test (from 1)'),
            flow: looseObject.optional().describe('A draft of the flow to test instead'),
          }),
        ),
      },
      responses: { 200: testStarted, ...errors(400, 401, 403, 404, 409) },
    }),
    async (c) => {
      const session = requireEdit(c);
      const { id } = c.req.valid('param');
      const stored = findFlow(id);
      const body = c.req.valid('json');
      let flow = stored.flow;
      if (body.flow === undefined) {
        refuseBroken(id);
      } else {
        const draft = parse(Flow, { ...body.flow, id }, 'flow');
        if (draft.kind !== stored.flow.kind) {
          throw new ValidationError('flow', [
            {
              code: 'custom',
              path: ['kind'],
              message: 'A flow stays a flow, a subflow a subflow',
              input: draft.kind,
            },
          ]);
        }
        const { flow: normalized, problems } = normalizeFlow(
          draft,
          context(await loadChoices(session, [draft])),
        );
        const first = errorsOf(problems)[0];
        if (first !== undefined)
          throw new ApiError(409, 'invalid_flow', `Fix the flow first: ${first.message}`);
        flow = normalized;
      }
      const entry = (body.entry ?? 1) - 1;
      if (flow.kind === 'flow' && entry >= flow.triggers.length) {
        throw new ValidationError('entry', [
          {
            code: 'custom',
            path: ['entry'],
            message: `The flow has ${String(flow.triggers.length)} trigger(s)`,
            input: body.entry,
          },
        ]);
      }
      const started = startRun(() =>
        engine.testRun(flow, { entry, values: body.values }, actorOf(session)),
      );
      return c.json(started, 200);
    },
  );

  const recentEvent = z.object({
    id: z.string(),
    timestamp: z.number(),
    who: z.string().optional().describe('Display name of the user in the payload'),
    summary: z.string().describe("The payload's text, or the trigger's label"),
    payload: anyJson,
  });

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/flows/recent-events',
      tags: ['flows'],
      summary: 'Recent events of a trigger, for test runs',
      description: `${EDIT} The newest 20 logged events of the trigger's event that match its filter, newest first. Answers 409 conflict for triggers that aren't events.`,
      security: SECURITY,
      request: {
        body: jsonBody(z.object({ trigger: looseObject.describe('A trigger of a flow') })),
      },
      responses: {
        200: json(z.object({ events: z.array(recentEvent) }), 'Up to 20 events'),
        ...errors(400, 401, 403, 409),
      },
    }),
    (c) => {
      requireEdit(c);
      const trigger = parse(Trigger, c.req.valid('json').trigger, 'trigger');
      if (trigger.type !== 'event') {
        throw new ApiError(409, 'conflict', 'Only event triggers have recent events');
      }
      const label =
        engine.catalog().triggers.find((t) => t.id === trigger.event)?.label ?? trigger.event;
      const events = deps.eventLog
        .recent(trigger.event, 100)
        .filter((event) => matchesFilter(event.payload, trigger.filter))
        .slice(0, 20)
        .map((event) => {
          const who = whoOf(event.payload);
          return {
            id: event.id,
            timestamp: event.timestamp,
            ...(who === undefined ? {} : { who }),
            summary: summaryOf(event.payload) ?? label,
            payload: event.payload,
          };
        });
      return c.json({ events }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/flows/{id}/runs',
      tags: ['flows'],
      summary: 'Runs of a flow, newest first',
      description: VIEW,
      security: SECURITY,
      request: {
        params: flowParams,
        query: z.object({ before: z.string().optional().describe('Only runs with a lower id') }),
      },
      responses: {
        200: json(z.object({ runs: z.array(runSummarySchema) }), '50 runs'),
        ...errors(401, 403, 404),
      },
    }),
    (c) => {
      requireRole(c, 'mod');
      const { id } = c.req.valid('param');
      findFlow(id);
      const { before } = c.req.valid('query');
      return c.json({ runs: runs.list(id, { limit: 50, ...(before ? { before } : {}) }) }, 200);
    },
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The first user-shaped field's display name: `user`, then any top-level object with one. */
function whoOf(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined;
  const candidates = [payload.user, ...Object.values(payload)];
  for (const candidate of candidates) {
    if (isRecord(candidate) && typeof candidate.displayName === 'string') {
      return candidate.displayName;
    }
  }
  return undefined;
}

function summaryOf(payload: unknown): string | undefined {
  return isRecord(payload) && typeof payload.text === 'string'
    ? payload.text.slice(0, 80)
    : undefined;
}
