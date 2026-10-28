/**
 * The variables plugin's server side: which display overlays are shown and which mode a flow
 * holds, the flow steps that change that, saved components, and the pickers' choices. Visibility
 * and holds live in memory: after a restart every overlay starts as configured and automatic.
 * Saved components live in the plugin's KV.
 */
import { randomUUID } from 'node:crypto';
import {
  coreContract,
  definePlugin,
  fail,
  ok,
  type CoreOverlayInfo,
  type Disposer,
} from '@petalbot/sdk';
import { slotValues, variableIdsOf } from './bindings.ts';
import { BUILTINS, FALLBACK, builtinOf, isBuiltin } from './builtins.ts';
import { flowChoices } from './choices.ts';
import { activeMode } from './component/conditions.ts';
import { AUTOMATIC, type SavedComponent } from './component/schema.ts';
import {
  DisplayConfig,
  MAX_COMPONENTS,
  SavedComponents,
  builtinReadOnly,
  componentInUse,
  componentNameTaken,
  componentNotFound,
  overlayNotFound,
  tooManyComponents,
  variablesContract,
} from './contract.ts';

interface OverlayState {
  /** Undefined: as configured. */
  readonly shown?: boolean;
  /** The mode a flow holds; undefined: automatic. */
  readonly held?: string;
  /** Ends a hold with a duration. */
  readonly stop?: Disposer;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const PREFIX = 'component:';
const idOf = (ref: string) => (ref.startsWith(PREFIX) ? ref.slice(PREFIX.length) : undefined);

/** Whether a stored config uses a component; read raw, so a broken config still counts. */
const uses = (instance: CoreOverlayInfo, ref: string) => instance.config.component === ref;

export default definePlugin(variablesContract, {
  dependencies: [coreContract],
  kv: { components: SavedComponents },

  setup(ctx) {
    const state = new Map<string, OverlayState>();

    const displays = async () =>
      (await ctx.call('core.overlays')).filter((instance) => instance.overlay === 'display');

    const configOf = (config: unknown) => {
      const parsed = DisplayConfig.safeParse(config);
      return parsed.success ? parsed.data : undefined;
    };

    const saved = async (): Promise<Readonly<Record<string, SavedComponent>>> =>
      (await ctx.kv.get('components')) ?? {};

    /** The component a ref names; the Counter for one that is gone. */
    const componentOf = async (ref: string): Promise<SavedComponent> => {
      const id = idOf(ref);
      return (id === undefined ? builtinOf(ref) : (await saved())[id]) ?? FALLBACK;
    };

    const takenNames = (components: Readonly<Record<string, SavedComponent>>, except?: string) => [
      ...BUILTINS.map((builtin) => builtin.component.name),
      ...Object.entries(components)
        .filter(([id]) => id !== except)
        .map(([, component]) => component.name),
    ];

    /** Writes the components unless `edit` answers a failure; the failure is returned. */
    const editComponents = async <F>(
      edit: (components: Record<string, SavedComponent>) => F | undefined,
    ): Promise<F | undefined> => {
      let failure: F | undefined;
      await ctx.kv.update('components', (current) => {
        const components = { ...current };
        failure = edit(components);
        return failure === undefined ? components : current;
      });
      if (failure === undefined) ctx.emit('variables.componentsChanged', {});
      return failure;
    };

    const notFound = (ref: string) =>
      fail(componentNotFound, { component: ref }, 'No such component');
    const readOnly = () =>
      fail(builtinReadOnly, {}, "Built-in components can't be changed. Make a copy to edit.");
    const tooMany = () =>
      fail(
        tooManyComponents,
        {},
        `There are ${String(MAX_COMPONENTS)} components already. Delete one first.`,
      );

    /**
     * Changes one instance and answers the mode that applies now. Only a change of the hold
     * (`holdChanged`) ends a running hold timer; showing and hiding leave it running.
     */
    const change = async (
      instance: string,
      next: (current: OverlayState) => OverlayState,
      holdChanged: boolean,
      seconds?: number,
    ) => {
      const found = (await displays()).find((candidate) => candidate.id === instance);
      if (found === undefined) {
        return fail(overlayNotFound, { instance }, `There is no overlay "${instance}"`);
      }
      const config = configOf(found.config);
      const component = await componentOf(config?.component ?? '');
      const current = state.get(instance) ?? {};
      const wanted = next(current);
      // A mode the component lacks (also one held from before it was removed) is automatic;
      // names match without case and hold the component's own spelling.
      const held = component.modes.find(
        (mode) => mode.name.toLowerCase() === wanted.held?.toLowerCase(),
      )?.name;
      const shown = wanted.shown ?? config?.startsShown ?? false;
      const keepTimer = !holdChanged && held !== undefined && held === current.held;
      if (!keepTimer) current.stop?.();
      const stop = keepTimer
        ? current.stop
        : held !== undefined && seconds !== undefined
          ? ctx.schedule.after(seconds * 1000, () => {
              void change(instance, (latest) => ({ shown: latest.shown ?? shown }), true);
            })
          : undefined;
      state.set(instance, {
        shown,
        ...(held === undefined ? {} : { held }),
        ...(stop === undefined ? {} : { stop }),
      });
      ctx.emit('variables.overlayChanged', { instance, shown, mode: held ?? null });
      const values =
        config === undefined
          ? {}
          : slotValues(
              config,
              component,
              await ctx.call('core.variableValues', { ids: variableIdsOf(config, component) }),
            );
      return ok({ mode: activeMode(component, values, held ?? null) });
    };

    return {
      rpc: {
        overlayState: async ({ instance }) => {
          const current = state.get(instance);
          if (current?.shown !== undefined) {
            return { shown: current.shown, mode: current.held ?? null };
          }
          // Nothing changed it yet: as configured (null for an unknown instance).
          const found = (await displays()).find((candidate) => candidate.id === instance);
          const config = found === undefined ? undefined : configOf(found.config);
          return { shown: config?.startsShown ?? null, mode: null };
        },

        component: ({ ref }) => componentOf(ref),

        components: async () => {
          const [components, instances] = await Promise.all([saved(), displays()]);
          const usedBy = (ref: string) =>
            instances
              .filter((instance) => uses(instance, ref))
              .map((instance) => ({ id: instance.id, name: instance.name }));
          const own = Object.entries(components)
            .map(([id, component]) => ({ ...component, ref: `${PREFIX}${id}` }))
            .sort((a, b) => a.name.localeCompare(b.name));
          return [
            ...BUILTINS.map((builtin) => ({
              ...builtin.component,
              ref: builtin.ref,
              builtin: true,
            })),
            ...own.map((component) => ({ ...component, builtin: false })),
          ].map((component) => ({ ...component, usedBy: usedBy(component.ref) }));
        },

        createComponent: async (component) => {
          const id = randomUUID();
          const failure = await editComponents((components) => {
            if (takenNames(components).some((name) => sameName(name, component.name))) {
              return fail(
                componentNameTaken,
                { name: component.name },
                `There is a component "${component.name}" already`,
              );
            }
            if (Object.keys(components).length >= MAX_COMPONENTS) return tooMany();
            components[id] = component;
            return undefined;
          });
          return failure ?? ok({ ref: `${PREFIX}${id}` });
        },

        importComponent: async (component) => {
          const id = randomUUID();
          let name = component.name;
          const failure = await editComponents((components) => {
            if (Object.keys(components).length >= MAX_COMPONENTS) return tooMany();
            const taken = takenNames(components);
            for (let n = 2; taken.some((other) => sameName(other, name)); n += 1) {
              name = `${component.name.slice(0, 34)} (${String(n)})`;
            }
            components[id] = { ...component, name };
            return undefined;
          });
          return failure ?? ok({ ref: `${PREFIX}${id}`, name });
        },

        updateComponent: async ({ ref, ...body }) => {
          if (isBuiltin(ref)) return readOnly();
          const id = idOf(ref);
          return (
            (await editComponents((components) => {
              const component = id === undefined ? undefined : components[id];
              if (id === undefined || component === undefined) return notFound(ref);
              components[id] = { ...body, name: component.name };
              return undefined;
            })) ?? ok({})
          );
        },

        renameComponent: async ({ ref, name }) => {
          if (isBuiltin(ref)) return readOnly();
          const id = idOf(ref);
          return (
            (await editComponents((components) => {
              const component = id === undefined ? undefined : components[id];
              if (id === undefined || component === undefined) return notFound(ref);
              if (takenNames(components, id).some((other) => sameName(other, name))) {
                return fail(componentNameTaken, { name }, `There is a component "${name}" already`);
              }
              components[id] = { ...component, name };
              return undefined;
            })) ?? ok({})
          );
        },

        deleteComponent: async ({ ref }) => {
          if (isBuiltin(ref)) return readOnly();
          const id = idOf(ref);
          const users = (await displays()).filter((instance) => uses(instance, ref));
          return (
            (await editComponents((components) => {
              const component = id === undefined ? undefined : components[id];
              if (id === undefined || component === undefined) return notFound(ref);
              if (users.length > 0) {
                const overlays = users.map((instance) => instance.name);
                return fail(
                  componentInUse,
                  { component: ref, overlays },
                  `"${component.name}" is used by ${overlays.join(', ')}. Pick another component there first.`,
                );
              }
              // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- ids are keys
              delete components[id];
              return undefined;
            })) ?? ok({})
          );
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
          return flowChoices(flows, permissions.mods['core.editFlows'] === true, role);
        },

        showOverlay: ({ instance }) =>
          change(instance, (current) => ({ ...current, shown: true }), false),

        hideOverlay: ({ instance }) =>
          change(instance, (current) => ({ ...current, shown: false }), false),

        switchMode: ({ instance, mode, seconds }) =>
          change(
            instance,
            (current) =>
              mode.toLowerCase() === AUTOMATIC
                ? { ...(current.shown === undefined ? {} : { shown: current.shown }) }
                : { ...current, held: mode },
            true,
            seconds,
          ),
      },
    };
  },
});
