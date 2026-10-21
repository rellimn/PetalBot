/**
 * The variables plugin's server side: which display overlays are shown in which look, the flow
 * steps that change that, saved styles, and the pickers' choices. Visibility lives in memory:
 * after a restart every overlay starts as configured. Saved styles live in the plugin's KV.
 */
import { randomUUID } from 'node:crypto';
import { coreContract, definePlugin, fail, ok, type CoreOverlayInfo } from '@petalbot/sdk';
import { flowChoices } from './choices.ts';
import {
  DisplayConfig,
  MAX_STYLES,
  SavedStyles,
  overlayNotFound,
  styleInUse,
  styleNameTaken,
  styleNotFound,
  tooManyStyles,
  variablesContract,
  type SavedStyle,
} from './contract.ts';
import { effectiveLook, resolveStyle } from './presets.ts';

interface Visibility {
  readonly shown: boolean;
  readonly look?: string;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether a stored config names a saved style; read raw, so a broken config still counts. */
const uses = (instance: CoreOverlayInfo, id: string) => instance.config.style === `style:${id}`;

export default definePlugin(variablesContract, {
  dependencies: [coreContract],
  kv: { styles: SavedStyles },

  setup(ctx) {
    /** Per instance: what a flow or a widget last set; no entry = as configured. */
    const state = new Map<string, Visibility>();

    const displays = async () =>
      (await ctx.call('core.overlays')).filter((instance) => instance.overlay === 'display');

    const configOf = (config: unknown) => {
      const parsed = DisplayConfig.safeParse(config);
      return parsed.success ? parsed.data : undefined;
    };

    const savedStyles = async (): Promise<Readonly<Record<string, SavedStyle>>> =>
      (await ctx.kv.get('styles')) ?? {};

    const stylesChanged = () => {
      ctx.emit('variables.stylesChanged', {});
    };

    /**
     * Changes one instance. A look its style lacks (also one kept from before that was renamed
     * since) is dropped, so the overlay shows the style's default look and flows keep working.
     */
    const change = async (
      instance: string,
      next: (current: Visibility | undefined) => Visibility,
    ) => {
      const found = (await displays()).find((candidate) => candidate.id === instance);
      if (found === undefined) {
        return fail(overlayNotFound, { instance }, `There is no overlay "${instance}"`);
      }
      const config = configOf(found.config);
      const style = resolveStyle(
        config ?? { style: 'preset:counter', looks: [], defaultLook: '' },
        await savedStyles(),
      );
      const wanted = next(state.get(instance));
      const has = (name: string) => style.looks.some((look) => look.name === name);
      const updated: Visibility =
        wanted.look === undefined || has(wanted.look) ? wanted : { shown: wanted.shown };
      state.set(instance, updated);
      ctx.emit('variables.overlayChanged', {
        instance,
        shown: updated.shown,
        look: updated.look ?? null,
      });
      return ok({ look: effectiveLook(style, updated.look).name });
    };

    /** Writes the saved styles unless `edit` answers a failure; the failure is returned. */
    const editStyles = async <F>(
      edit: (styles: Record<string, SavedStyle>) => F | undefined,
    ): Promise<F | undefined> => {
      let failure: F | undefined;
      await ctx.kv.update('styles', (current) => {
        const styles = { ...current };
        failure = edit(styles);
        return failure === undefined ? styles : current;
      });
      if (failure === undefined) stylesChanged();
      return failure;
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

        style: async ({ ref }) =>
          ref === 'custom'
            ? null
            : resolveStyle({ style: ref, looks: [], defaultLook: '' }, await savedStyles()),

        styles: async () => {
          const [styles, instances] = await Promise.all([savedStyles(), displays()]);
          return Object.entries(styles)
            .map(([id, style]) => ({
              id,
              ...style,
              usedBy: instances
                .filter((instance) => uses(instance, id))
                .map((instance) => ({ id: instance.id, name: instance.name })),
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
        },

        createStyle: async (style) => {
          const id = randomUUID();
          const failure = await editStyles((styles) => {
            if (Object.values(styles).some((other) => sameName(other.name, style.name))) {
              return fail(
                styleNameTaken,
                { name: style.name },
                `There is a style "${style.name}" already`,
              );
            }
            if (Object.keys(styles).length >= MAX_STYLES) {
              return fail(
                tooManyStyles,
                {},
                `There are ${String(MAX_STYLES)} styles already. Delete one first.`,
              );
            }
            styles[id] = style;
            return undefined;
          });
          return failure ?? ok({ id });
        },

        updateStyle: async ({ id, looks, defaultLook }) =>
          (await editStyles((styles) => {
            const style = styles[id];
            if (style === undefined) return fail(styleNotFound, { style: id }, 'No such style');
            styles[id] = { ...style, looks, defaultLook };
            return undefined;
          })) ?? ok({}),

        renameStyle: async ({ id, name }) =>
          (await editStyles((styles) => {
            const style = styles[id];
            if (style === undefined) return fail(styleNotFound, { style: id }, 'No such style');
            const taken = Object.entries(styles).some(
              ([other, { name: otherName }]) => other !== id && sameName(otherName, name),
            );
            if (taken) {
              return fail(styleNameTaken, { name }, `There is a style "${name}" already`);
            }
            styles[id] = { ...style, name };
            return undefined;
          })) ?? ok({}),

        deleteStyle: async ({ id }) => {
          const users = (await displays()).filter((instance) => uses(instance, id));
          return (
            (await editStyles((styles) => {
              const style = styles[id];
              if (style === undefined) return fail(styleNotFound, { style: id }, 'No such style');
              if (users.length > 0) {
                const overlays = users.map((instance) => instance.name);
                return fail(
                  styleInUse,
                  { style: id, overlays },
                  `"${style.name}" is used by ${overlays.join(', ')}. Pick another style there first.`,
                );
              }
              // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- ids are keys
              delete styles[id];
              return undefined;
            })) ?? ok({})
          );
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
