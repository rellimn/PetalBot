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

    /** Changes one instance, checking that it exists and has the look. */
    const change = async (
      instance: string,
      next: (current: Visibility | undefined) => Visibility,
    ) => {
      const found = (await displays()).find((candidate) => candidate.id === instance);
      if (found === undefined) {
        return fail(overlayNotFound, { instance }, `There is no overlay "${instance}"`);
      }
      const updated = next(state.get(instance));
      if (updated.look !== undefined) {
        const parsed = DisplayConfig.safeParse(found.config);
        const looks = parsed.success ? parsed.data.looks.map((look) => look.name) : [];
        if (!looks.includes(updated.look)) {
          return fail(
            lookNotFound,
            { instance, look: updated.look },
            `"${found.name}" has no look "${updated.look}"`,
          );
        }
      }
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
        overlayState: ({ instance }) => {
          const current = state.get(instance);
          return { shown: current?.shown ?? null, look: current?.look ?? null };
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
          change(instance, (current) => {
            const kept = look ?? current?.look;
            return kept === undefined ? { shown: true } : { shown: true, look: kept };
          }),

        hideOverlay: ({ instance }) =>
          change(instance, (current) =>
            current?.look === undefined ? { shown: false } : { shown: false, look: current.look },
          ),

        switchLook: ({ instance, look }) =>
          change(instance, (current) => ({ shown: current?.shown ?? false, look })),
      },
    };
  },
});
