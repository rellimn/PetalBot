/**
 * The variables plugin: shows the core's variables on stream (the Variable display overlay, drawn
 * by a component) and on the dashboard (Variable and Run flow widgets), and gives flows steps to
 * show, hide and switch the mode of display overlays.
 *
 * It never changes variables on its own: the widgets call the core's browser-only RPCs directly,
 * and the core checks who pressed (see `coreContract`).
 */
import { z } from 'zod';
import {
  Choices,
  Result,
  choice,
  coreContract,
  defineContract,
  defineFailure,
} from '@petalbot/sdk';
import {
  ComponentFields,
  ComponentName,
  SavedComponent,
  refineComponent,
} from './component/schema.ts';

export const overlayNotFound = defineFailure({
  code: 'overlay-not-found',
  reason: 'not-found',
  details: z.object({ instance: z.string() }),
});
export const componentNotFound = defineFailure({
  code: 'component-not-found',
  reason: 'not-found',
  details: z.object({ component: z.string() }),
});
export const componentNameTaken = defineFailure({
  code: 'component-name-taken',
  reason: 'custom',
  details: z.object({ name: z.string() }),
});
export const tooManyComponents = defineFailure({
  code: 'too-many-components',
  reason: 'custom',
  details: z.object({}),
});
/** The message names the overlays that use it. */
export const componentInUse = defineFailure({
  code: 'component-in-use',
  reason: 'custom',
  details: z.object({ component: z.string(), overlays: z.array(z.string()) }),
});
export const builtinReadOnly = defineFailure({
  code: 'builtin-read-only',
  reason: 'custom',
  details: z.object({}),
});

/** A built-in component (`builtin:counter`) or a saved one (`component:<id>`). */
export const ComponentRef = z.string().regex(/^(builtin:[a-z0-9-]+|component:[A-Za-z0-9-]+)$/);

export const MAX_COMPONENTS = 50;
/** Saved components by id. */
export const SavedComponents = z
  .record(z.string(), SavedComponent)
  .refine((components) => Object.keys(components).length <= MAX_COMPONENTS, {
    message: `At most ${String(MAX_COMPONENTS)} components`,
  });

export const DisplayConfig = z.object({
  variable: choice('variables.variableOptions').describe('The variable to show'),
  component: ComponentRef.default('builtin:counter'),
  /** By slot id; each entry is a `Binding` (bindings.ts), parsed when used. */
  bindings: z.record(z.string(), z.unknown()).default({}),
  startsShown: z.boolean().default(false),
});
export type DisplayConfig = z.output<typeof DisplayConfig>;

const OverlayRef = { instance: choice('variables.overlayOptions').meta({ title: 'Overlay' }) };
/** `mode`: the mode the overlay is in now. */
const OverlayStepResult = Result(z.object({ mode: z.string() }), [overlayNotFound]);
const RefInput = z.object({ ref: ComponentRef });

export const variablesContract = defineContract({
  id: 'variables',
  // Must equal the package.json version.
  version: '3.2.0',

  events: {
    /** A flow or a widget showed, hid or held a mode of an overlay; `mode` is the held mode. */
    overlayChanged: {
      schema: z.object({ instance: z.string(), shown: z.boolean(), mode: z.string().nullable() }),
      expose: ['panel', 'overlay'],
    },
    /** A component was created, changed, renamed or deleted. */
    componentsChanged: { schema: z.object({}), expose: ['panel', 'overlay'] },
  },

  rpc: {
    /** As configured until a flow or widget changes it; `mode` is the held mode (null: none). */
    overlayState: {
      kind: 'query',
      input: z.object({ instance: z.string() }),
      output: z.object({ shown: z.boolean().nullable(), mode: z.string().nullable() }),
      expose: { panel: 'mod', overlay: true },
    },
    /** A built-in or saved component; a missing one answers the Counter. */
    component: {
      kind: 'query',
      input: RefInput,
      output: SavedComponent,
      expose: { panel: 'owner', overlay: true },
    },
    /** Built-ins first, then saved components by name, with the overlays that use them. */
    components: {
      kind: 'query',
      output: z.array(
        ComponentFields.extend({
          name: ComponentName,
          ref: z.string(),
          builtin: z.boolean(),
          usedBy: z.array(z.object({ id: z.string(), name: z.string() })),
        }),
      ),
      expose: { panel: 'owner' },
    },
    createComponent: {
      input: SavedComponent,
      output: Result(z.object({ ref: z.string() }), [componentNameTaken, tooManyComponents]),
      expose: { panel: 'owner' },
    },
    /** Like create, but a taken name gets " (2)", " (3)", ... */
    importComponent: {
      input: SavedComponent,
      output: Result(z.object({ ref: z.string(), name: z.string() }), [tooManyComponents]),
      expose: { panel: 'owner' },
    },
    /** Changes a component for every overlay that uses it. */
    updateComponent: {
      input: refineComponent(ComponentFields.extend({ ref: ComponentRef })),
      output: Result(z.object({}), [componentNotFound, builtinReadOnly]),
      expose: { panel: 'owner' },
    },
    renameComponent: {
      input: RefInput.extend({ name: ComponentName }),
      output: Result(z.object({}), [componentNotFound, componentNameTaken, builtinReadOnly]),
      expose: { panel: 'owner' },
    },
    /** Refused while an overlay uses it. */
    deleteComponent: {
      input: RefInput,
      output: Result(z.object({}), [componentNotFound, componentInUse, builtinReadOnly]),
      expose: { panel: 'owner' },
    },
    /** Global variables, for pickers. */
    variableOptions: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    /** The display overlay's instances, for pickers. */
    overlayOptions: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    /** Manual flows the caller may run, for pickers. */
    flowOptions: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    showOverlay: {
      input: z.object(OverlayRef),
      output: OverlayStepResult,
      expose: { panel: 'mod' },
      flow: {
        label: 'Show overlay',
        group: 'stream',
        description: 'Shows a Variable display overlay',
      },
    },
    hideOverlay: {
      input: z.object(OverlayRef),
      output: OverlayStepResult,
      expose: { panel: 'mod' },
      flow: {
        label: 'Hide overlay',
        group: 'stream',
        description: 'Hides a Variable display overlay',
      },
    },
    switchMode: {
      input: z.object({
        ...OverlayRef,
        mode: z.string().trim().min(1).max(30).meta({
          title: 'Mode',
          description: 'A mode of the display, or "automatic" to let its conditions decide again.',
        }),
        seconds: z.number().int().min(1).max(3600).optional().meta({
          title: 'Seconds',
          description: 'Holds the mode this long, then its conditions decide again.',
        }),
      }),
      output: OverlayStepResult,
      expose: { panel: 'mod' },
      flow: {
        label: 'Switch overlay mode',
        group: 'stream',
        description: 'Holds a mode of a Variable display, or lets its conditions decide again',
      },
    },
  },

  widgets: {
    value: {
      config: z.object({
        variable: choice('variables.variableOptions').describe('Which variable'),
        plus: z.boolean().default(false).meta({ title: '+ button' }),
        minus: z.boolean().default(false).meta({ title: '- button' }),
        set: z.boolean().default(false).meta({ title: 'Set... button' }),
        reset: z.boolean().default(false).meta({ title: 'Reset button' }),
        amount: z.number().int().min(1).max(1000).default(1).describe('How much + and - change.'),
        overlay: choice('variables.overlayOptions').optional().meta({ title: 'Show/Hide button' }),
      }),
    },
    'run-flow': {
      config: z.object({
        flow: choice('variables.flowOptions').describe('Which manual flow'),
        label: z.string().max(40).default('').describe('Button text (default: Run)'),
        confirm: z.boolean().default(false).describe('Ask before running'),
      }),
    },
  },

  overlays: {
    display: {
      dependencies: [coreContract],
      config: DisplayConfig,
      events: ['variables.overlayChanged', 'variables.componentsChanged', 'core.variableChanged'],
      rpc: ['variables.overlayState', 'variables.component', 'core.variableValues'],
    },
  },
});
