import { z } from 'zod';
import { Choices, choice } from './choice.ts';
import { defineContract } from './contract.ts';
import { Result, defineFailure } from './result.ts';

export const CoreVariableValue = z.union([z.number(), z.string(), z.boolean()]);
export type CoreVariableValue = z.output<typeof CoreVariableValue>;

export const CoreVariableInfo = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['number', 'text', 'yesno']),
  scope: z.enum(['global', 'viewer']),
  /** The owner lets mods change it from widgets. */
  modsMayUse: z.boolean(),
});
export type CoreVariableInfo = z.output<typeof CoreVariableInfo>;

export const CoreFlowInfo = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  /** The owner lets mods run it from widgets. */
  modsMayUse: z.boolean(),
});
export type CoreFlowInfo = z.output<typeof CoreFlowInfo>;

export const CoreOverlayInfo = z.object({
  id: z.string(),
  name: z.string(),
  overlay: z.string(),
  config: z.record(z.string(), z.unknown()),
});
export type CoreOverlayInfo = z.output<typeof CoreOverlayInfo>;

/** A stream theme token's definition: its name (without `--theme-`), kind and group. */
export const CoreTokenDefinition = z.object({
  name: z.string(),
  kind: z.enum(['color', 'size', 'font', 'other']),
  /** A fixed token's group, or `own` for the owner's own tokens. */
  group: z.enum(['colors', 'fonts', 'sizes', 'spacing', 'radius', 'own']),
});
export type CoreTokenDefinition = z.output<typeof CoreTokenDefinition>;

export const variableNotFound = defineFailure({
  code: 'variable-not-found',
  reason: 'not-found',
  details: z.object({ variable: z.string() }),
});
export const flowNotFound = defineFailure({
  code: 'flow-not-found',
  reason: 'not-found',
  details: z.object({ flow: z.string() }),
});
/** The flow can't be run by hand now; the message says why. */
export const flowNotRunnable = defineFailure({
  code: 'flow-not-runnable',
  reason: 'custom',
  details: z.object({ flow: z.string() }),
});
export const themeNotFound = defineFailure({
  code: 'theme-not-found',
  reason: 'not-found',
  details: z.object({ theme: z.string() }),
});
export const notAllowed = defineFailure({
  code: 'not-allowed',
  reason: 'forbidden',
  details: z.object({}),
});

/** A template that doesn't parse, or a value in it that failed without `??`. */
export const templateFailed = defineFailure({
  code: 'template-failed',
  reason: 'custom',
  details: z.object({ message: z.string() }),
});

const VariableRef = z.object({ variable: z.string() });

/**
 * The contract the core itself provides: flows and variables for plugins. Plugins depend on it
 * like on any plugin (`dependencies: [coreContract]`, manifest `"core": "^1.0.0"`).
 *
 * Plugins may read. Changing a variable and running a flow are browser-only: the core accepts
 * them only from a panel user's own call (a widget button), never from plugin server code, so a
 * plugin can't change user variables on its own, not even while it handles that user's call.
 */
export const coreContract = defineContract({
  id: 'core',
  version: '2.2.0',
  permissions: {
    editFlows: {
      label: 'Edit flows',
      description: 'Create, change, delete and import flows; switch them on and off; run any flow.',
      group: 'Flows and variables',
    },
    editVariables: {
      label: 'Edit variables',
      description: 'Create, change and delete variables; set any variable.',
      group: 'Flows and variables',
    },
    editThemes: {
      label: 'Edit themes',
      description: 'Create, change, delete and switch stream themes.',
      group: 'Stream themes',
    },
  },
  events: {
    /** A global variable's value changed (per-viewer values are not announced). */
    variableChanged: {
      schema: z.object({
        variable: z.string(),
        name: z.string(),
        value: CoreVariableValue,
        previous: CoreVariableValue,
      }),
      expose: ['panel', 'overlay'],
    },
    /** Flows, variables, themes or overlay instances changed: refetch the lists. */
    listsChanged: { schema: z.object({}), expose: ['panel'] },
    /** An owner changed what mods may do: refetch `core.permissions`. */
    permissionsChanged: { schema: z.object({}), expose: ['panel'] },
  },
  rpc: {
    variables: { kind: 'query', output: z.array(CoreVariableInfo), expose: { panel: 'mod' } },
    /** Flows with a "Manually" trigger. */
    manualFlows: { kind: 'query', output: z.array(CoreFlowInfo), expose: { panel: 'mod' } },
    /** Instance-wide settings plugins need: the time zone for parsing and showing times. */
    instance: {
      kind: 'query',
      output: z.object({ timeZone: z.string() }),
      expose: { panel: 'mod' },
    },
    /** What mods may do: every permission running plugins declare, by qualified name. */
    permissions: {
      kind: 'query',
      output: z.object({ mods: z.record(z.string(), z.boolean()) }),
      expose: { panel: 'mod' },
    },
    /** Values of global variables by id, with their names; unknown and per-viewer ids are left out. */
    variableValues: {
      kind: 'query',
      input: z.object({ ids: z.array(z.string()).max(20) }),
      output: z.record(z.string(), z.object({ name: z.string(), value: CoreVariableValue })),
      expose: { panel: 'mod', overlay: true },
    },
    /**
     * Renders a template like a flow step does: `values` are its roots (`user`, `command`, ...),
     * with their flow types in `types` (so a per-viewer variable reads `user`'s value and times
     * show as times); variables by name or id, and plugin values read as the calling plugin.
     * Not for browsers.
     */
    render: {
      kind: 'query',
      input: z.object({
        template: z.string().max(2000),
        values: z.record(z.string(), z.unknown()),
        types: z.record(z.string(), z.unknown()).optional(),
      }),
      output: Result(z.object({ text: z.string(), warnings: z.array(z.string()) }), [
        templateFailed,
      ]),
    },
    /**
     * Which variables the calling plugin uses, by variable id, with labels like `!deaths`: the
     * Variables page shows them and deleting such a variable is refused. Replaces the plugin's
     * previous report (an empty record clears it); forgotten when the plugin stops. Not for
     * browsers.
     */
    reportVariableUses: {
      input: z.object({
        uses: z.record(z.string(), z.array(z.string().max(60)).max(200)),
      }),
      output: z.object({}),
    },
    /** The calling plugin's overlay instances. Not for browsers. */
    overlays: { kind: 'query', output: z.array(CoreOverlayInfo) },
    /** Browser-only. */
    setVariable: {
      input: VariableRef.extend({ value: CoreVariableValue }),
      output: Result(z.object({ value: CoreVariableValue }), [variableNotFound, notAllowed]),
      expose: { panel: 'mod' },
    },
    /** Browser-only; number variables. */
    addToVariable: {
      input: VariableRef.extend({ amount: z.number() }),
      output: Result(z.object({ value: z.number() }), [variableNotFound, notAllowed]),
      expose: { panel: 'mod' },
    },
    /** Browser-only. */
    resetVariable: {
      input: VariableRef,
      output: Result(z.object({ value: CoreVariableValue }), [variableNotFound, notAllowed]),
      expose: { panel: 'mod' },
    },
    /** Stream themes, for pickers: the built-in theme first. */
    themeOptions: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    /**
     * A stream theme's tokens (names without `--theme-`), for previews: the active theme when
     * `theme` is missing or unknown.
     */
    themeTokens: {
      kind: 'query',
      input: z.object({ theme: z.string().optional() }),
      output: z.record(z.string(), z.string()),
      expose: { panel: 'mod' },
    },
    /**
     * Every stream theme token with its kind and group: the fixed tokens in their order, then the
     * own tokens (`group: 'own'`). Refresh it on `core.listsChanged`.
     */
    themeTokenDefinitions: {
      kind: 'query',
      output: z.array(CoreTokenDefinition),
      expose: { panel: 'mod' },
    },
    /** Makes a stream theme active for every overlay that follows the active theme. */
    switchTheme: {
      input: z.object({ theme: choice('core.themeOptions').meta({ title: 'Theme' }) }),
      output: Result(z.object({}), [themeNotFound]),
      flow: {
        label: 'Switch stream theme',
        group: 'stream',
        description: 'Makes a stream theme active for every overlay that follows it',
      },
    },
    /** Browser-only; flows with a "Manually" trigger. The presser is the run's actor. */
    runFlow: {
      input: z.object({ flow: z.string() }),
      output: Result(z.object({ runId: z.string() }), [flowNotFound, flowNotRunnable, notAllowed]),
      expose: { panel: 'mod' },
    },
  },
});
