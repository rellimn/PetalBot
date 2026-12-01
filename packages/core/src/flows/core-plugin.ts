import { templateWithIds, type FlowContext, type FlowType, type Variable } from '@petalbot/flows';
import {
  AccessError,
  ValidationError,
  coreContract,
  definePlugin,
  fail,
  flowNotFound,
  flowNotRunnable,
  notAllowed,
  ok,
  templateFailed,
  themeNotFound,
  variableNotFound,
  type Actor,
  type AnyPluginDefinition,
  type CoreVariableValue,
  type PanelUser,
  type RpcMeta,
  type Via,
} from '@petalbot/sdk';
import type { OverlayInstanceStore } from '../server/overlays/instance-store.ts';
import type { Permissions } from '../permissions.ts';
import type { ThemeStore } from '../server/themes/theme-store.ts';
import { FIXED_TOKENS } from '../server/themes/tokens.ts';
import type { CoreSettings } from './core-settings.ts';
import { FlowRunError, type FlowEngine } from './engine.ts';
import type { FlowStore } from './flow-store.ts';
import type { PluginUses } from './plugin-uses.ts';
import { renderText } from './resolve.ts';
import { firstFlowError } from './run-checks.ts';
import type { VariableStore } from './variable-store.ts';

export interface CorePluginDeps {
  readonly flows: FlowStore;
  readonly variables: VariableStore;
  readonly engine: FlowEngine;
  readonly settings: CoreSettings;
  readonly overlays: OverlayInstanceStore;
  readonly themes: ThemeStore;
  readonly pluginUses: PluginUses;
  readonly permissions: Permissions;
  /** Calls an RPC as the core on someone's behalf (plugin values in `render`). */
  readonly call: (
    name: string,
    input: unknown,
    options: { readonly actor: Actor; readonly via: Via },
  ) => Promise<unknown>;
}

const isFlowType = (value: unknown): value is FlowType =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { kind?: unknown }).kind === 'string';

const JS_TYPE: Readonly<Record<Variable['type'], string>> = {
  number: 'number',
  text: 'string',
  yesno: 'boolean',
};

/** The panel user of a direct browser call; anything else may not write or run. */
function presser(name: string, meta: RpcMeta): PanelUser {
  if (meta.caller !== 'client' || meta.client?.kind !== 'panel') {
    throw new AccessError(`core.${name} can only be called from the panel`);
  }
  return meta.client.user;
}

function invalid(what: string, message: string, input: unknown): ValidationError {
  return new ValidationError(what, [{ code: 'custom', path: [], message, input }]);
}

/** The built-in plugin behind `coreContract`. */
export function createCorePlugin(deps: CorePluginDeps): AnyPluginDefinition {
  const { flows, variables, engine, settings, overlays, themes, pluginUses, permissions, call } =
    deps;
  const context = (): FlowContext => ({
    catalog: engine.catalog(),
    flows: flows.list().map((stored) => stored.flow),
    variables: variables.list(),
  });
  const refused = () => fail(notAllowed, {}, 'The owner has not allowed mods to change this');

  /** The global variable a write names, or a failure. */
  const writable = (name: string, id: string, meta: RpcMeta) => {
    const user = presser(name, meta);
    const variable = variables.get(id);
    if (variable === undefined) {
      return { failure: fail(variableNotFound, { variable: id }, `Unknown variable "${id}"`) };
    }
    if (variable.scope !== 'global') {
      throw invalid('variable', 'This variable is per viewer', id);
    }
    const item = { modsMayUse: variables.modsMayUse(id), permission: 'core.editVariables' };
    if (!permissions.mayUse(user.role, item)) return { failure: refused() };
    return { variable };
  };

  return definePlugin(coreContract, {
    setup(ctx) {
      const stopVariables = variables.onChange((change) => {
        if (change.viewer !== undefined) return;
        const variable = variables.get(change.variableId);
        if (variable === undefined) return;
        ctx.emit('core.variableChanged', {
          variable: variable.id,
          name: variable.name,
          value: change.value,
          previous: change.previous,
        });
      });
      const listsChanged = () => {
        ctx.emit('core.listsChanged', {});
      };
      const stopEngine = engine.onChange(listsChanged);
      const stopUpdates = overlays.onUpdate(listsChanged);
      const stopRevokes = overlays.onRevoke(listsChanged);
      const stopThemes = themes.onChange(listsChanged);
      const stopPermissions = permissions.onChange(() => {
        ctx.emit('core.permissionsChanged', {});
      });
      ctx.onDispose(() => {
        stopPermissions();
        stopThemes();
        stopVariables();
        stopEngine();
        stopUpdates();
        stopRevokes();
      });

      return {
        rpc: {
          variables: () =>
            variables.list().map((variable) => ({
              id: variable.id,
              name: variable.name,
              type: variable.type,
              scope: variable.scope,
              modsMayUse: variables.modsMayUse(variable.id),
            })),

          manualFlows: () =>
            flows
              .list()
              .filter((stored) => stored.flow.triggers.some((t) => t.type === 'manual'))
              .map((stored) => ({
                id: stored.flow.id,
                name: stored.flow.name,
                enabled: stored.enabled,
                modsMayUse: stored.modsMayUse,
              })),

          permissions: () => ({
            mods: Object.fromEntries(permissions.list().map((view) => [view.name, view.mods])),
          }),

          instance: () => ({ timeZone: settings.timeZone() }),

          reportVariableUses: ({ uses }, meta) => {
            if (meta.caller === 'client') {
              throw new AccessError('core.reportVariableUses is for plugins');
            }
            pluginUses.report(meta.caller, uses);
            return {};
          },

          render: async ({ template, values, types = {} }, meta) => {
            const actor: Actor = { kind: 'plugin', pluginId: meta.caller };
            const via: Via = { kind: 'flow', flowId: 'render', name: 'Render', runId: 'render' };
            const rendered = await renderText(templateWithIds(template, variables.list()), {
              catalog: engine.catalog(),
              roots: new Map(Object.entries(values)),
              // Plugins are trusted code: the types only decide defaults and how values show.
              rootTypes: {
                types: new Map(
                  Object.entries(types).filter((entry): entry is [string, FlowType] =>
                    isFlowType(entry[1]),
                  ),
                ),
                optional: new Set(),
              },
              steps: new Map(),
              variables,
              call: (name, input) => call(name, input, { actor, via }),
              timeZone: settings.timeZone(),
            });
            return rendered.ok
              ? { ok: true as const, text: rendered.text, warnings: [...rendered.warnings] }
              : fail(templateFailed, { message: rendered.error }, rendered.error);
          },

          variableValues: ({ ids }) => {
            const values: Record<string, { name: string; value: CoreVariableValue }> = {};
            for (const id of ids) {
              const variable = variables.get(id);
              if (variable?.scope !== 'global') continue;
              values[id] = { name: variable.name, value: variables.read(id) };
            }
            return values;
          },

          overlays: (_input, meta) =>
            overlays
              .list()
              .filter((instance) => instance.pluginId === meta.caller)
              .map((instance) => ({
                id: instance.id,
                name: instance.name,
                overlay: instance.overlay,
                config: { ...instance.config },
              })),

          themeOptions: () =>
            themes.list().map((theme) => ({ value: theme.id, label: theme.name })),

          themeTokens: ({ theme }) => themes.tokensOf(theme),

          themeTokenDefinitions: () => [
            ...FIXED_TOKENS.map(({ name, kind, group }) => ({ name, kind, group })),
            ...themes.ownTokens().map(({ name, kind }) => ({ name, kind, group: 'own' as const })),
          ],

          switchTheme: ({ theme: id }) => {
            if (themes.get(id) === undefined) {
              return fail(themeNotFound, { theme: id }, `Unknown stream theme "${id}"`);
            }
            themes.setActive(id);
            return ok({});
          },

          setVariable: ({ variable: id, value }, meta) => {
            const found = writable('setVariable', id, meta);
            if (found.failure) return found.failure;
            if (typeof value !== JS_TYPE[found.variable.type]) {
              throw invalid('value', `Expected ${found.variable.type}`, value);
            }
            return ok({ value: variables.write(id, value) });
          },

          addToVariable: ({ variable: id, amount }, meta) => {
            const found = writable('addToVariable', id, meta);
            if (found.failure) return found.failure;
            if (found.variable.type !== 'number') {
              throw invalid('variable', 'Only number variables can be added to', id);
            }
            return ok({ value: variables.add(id, amount) });
          },

          resetVariable: ({ variable: id }, meta) => {
            const found = writable('resetVariable', id, meta);
            if (found.failure) return found.failure;
            return ok({ value: variables.reset(id) });
          },

          runFlow: ({ flow: id }, meta) => {
            const user = presser('runFlow', meta);
            const stored = flows.get(id);
            if (stored === undefined) {
              return fail(flowNotFound, { flow: id }, `Unknown flow "${id}"`);
            }
            const item = { modsMayUse: stored.modsMayUse, permission: 'core.editFlows' };
            if (!permissions.mayUse(user.role, item)) return refused();
            if (!stored.flow.triggers.some((t) => t.type === 'manual')) {
              return fail(
                flowNotRunnable,
                { flow: id },
                'Only flows started "Manually" can be run by hand',
              );
            }
            const problem = firstFlowError(stored.flow, context());
            if (problem !== undefined) {
              return fail(flowNotRunnable, { flow: id }, `Fix the flow first: ${problem}`);
            }
            try {
              return ok(engine.runManually(id, { kind: 'user', user }));
            } catch (error) {
              if (error instanceof FlowRunError) {
                return fail(flowNotRunnable, { flow: id }, error.message);
              }
              throw error;
            }
          },
        },
      };
    },
  });
}
