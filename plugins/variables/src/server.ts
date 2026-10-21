/**
 * The variables plugin's server side: which display overlays are shown in which look, the flow
 * steps that change that, and the pickers' choices. Visibility lives in memory: after a restart
 * every overlay starts as configured.
 */
import { coreContract, definePlugin, fail, ok } from '@petalbot/sdk';
import { flowChoices } from './choices.ts';
import { DisplayConfig, lookNotFound, overlayNotFound, variablesContract } from './contract.ts';

interface Visibility {
  readonly shown: boolean;
  readonly look?: string;
}

export default definePlugin(variablesContract, {
  dependencies: [coreContract],

  setup(ctx) {
    /** Per instance: what a flow or a widget last set; no entry = as configured. */
    const state = new Map<string, Visibility>();

    const displays = async () =>
      (await ctx.call('core.overlays')).filter((instance) => instance.overlay === 'display');

    const configOf = (config: unknown) => {
      const parsed = DisplayConfig.safeParse(config);
      return parsed.success ? parsed.data : undefined;
    };

    /**
     * Changes one instance, checking that it exists and has the look the call names. A look only
     * kept from before that the owner removed since is dropped (back to the default look), so
     * Show and Hide keep working.
     */
    const change = async (
      instance: string,
      given: string | undefined,
      next: (current: Visibility | undefined) => Visibility,
    ) => {
      const found = (await displays()).find((candidate) => candidate.id === instance);
      if (found === undefined) {
        return fail(overlayNotFound, { instance }, `There is no overlay "${instance}"`);
      }
      const looks = configOf(found.config)?.looks.map((look) => look.name) ?? [];
      if (given !== undefined && !looks.includes(given)) {
        return fail(
          lookNotFound,
          { instance, look: given },
          `"${found.name}" has no look "${given}"`,
        );
      }
      const wanted = next(state.get(instance));
      const updated: Visibility =
        wanted.look === undefined || looks.includes(wanted.look) ? wanted : { shown: wanted.shown };
      state.set(instance, updated);
      ctx.emit('variables.overlayChanged', {
        instance,
        shown: updated.shown,
        look: updated.look ?? null,
      });
      return ok({});
    };

    return {
      rpc: {
        overlayState: async ({ instance }) => {
          const current = state.get(instance);
          if (current !== undefined) return { shown: current.shown, look: current.look ?? null };
          // Nothing changed it yet: as configured (null for an unknown instance).
          const found = (await displays()).find((candidate) => candidate.id === instance);
          const config = found === undefined ? undefined : configOf(found.config);
          return { shown: config?.startsShown ?? null, look: null };
        },

        variableOptions: async () =>
          (await ctx.call('core.variables'))
            .filter((variable) => variable.scope === 'global')
            .map((variable) => ({ value: variable.id, label: variable.name })),

        overlayOptions: async () =>
          (await displays()).map((instance) => ({ value: instance.id, label: instance.name })),

        flowOptions: async (_input, { client }) => {
          const [flows, permissions] = await Promise.all([
            ctx.call('core.manualFlows'),
            ctx.call('core.permissions'),
          ]);
          const role = client?.kind === 'panel' ? client.user.role : undefined;
          return flowChoices(flows, permissions.modsMayEdit, role);
        },

        showOverlay: ({ instance, look }) =>
          change(instance, look, (current) => {
            const kept = look ?? current?.look;
            return kept === undefined ? { shown: true } : { shown: true, look: kept };
          }),

        hideOverlay: ({ instance }) =>
          change(instance, undefined, (current) =>
            current?.look === undefined ? { shown: false } : { shown: false, look: current.look },
          ),

        switchLook: ({ instance, look }) =>
          change(instance, look, (current) => ({ shown: current?.shown ?? false, look })),
      },
    };
  },
});
