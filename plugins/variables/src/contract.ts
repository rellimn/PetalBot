/**
 * The variables plugin: shows the core's variables on stream (the Variable display overlay) and on
 * the dashboard (Variable and Run flow widgets), and gives flows steps to show and hide overlays.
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

export const overlayNotFound = defineFailure({
  code: 'overlay-not-found',
  reason: 'not-found',
  details: z.object({ instance: z.string() }),
});
export const lookNotFound = defineFailure({
  code: 'look-not-found',
  reason: 'not-found',
  details: z.object({ instance: z.string(), look: z.string() }),
});

const LookName = z.string().trim().min(1).max(30);

/** One way the display can look; flows switch between them by name. */
export const Look = z.object({
  name: LookName,
  /** CSS font-family; empty = the overlay host's font. */
  font: z.string().max(100).default(''),
  /** Font size in px. */
  size: z.number().int().min(8).max(400).default(48),
  color: z.string().max(40).default('#ffffff'),
  /** CSS color behind the text; empty = none. */
  backdrop: z.string().max(40).default(''),
  /** Corner radius of the backdrop in px. */
  radius: z.number().int().min(0).max(200).default(12),
  /** Backdrop image URL; empty = none. */
  image: z.union([z.url(), z.literal('')]).default(''),
  /** Extra CSS, active while this look is. */
  css: z.string().max(20_000).default(''),
});
export type Look = z.output<typeof Look>;
export type LookInput = z.input<typeof Look>;

export const DisplayConfig = z.object({
  /** A template over variables, stored with ids: `{vars.#<id>} hydrates`. */
  template: z.string().max(500).default(''),
  startsShown: z.boolean().default(false),
  looks: z
    .array(Look)
    .min(1)
    .max(10)
    .prefault([{ name: 'Normal' }])
    .refine((looks) => new Set(looks.map((look) => look.name)).size === looks.length, {
      message: 'Each look needs its own name',
    }),
  /** The look shown unless a flow switches it; falls back to the first look. */
  defaultLook: LookName.default('Normal'),
});
export type DisplayConfig = z.output<typeof DisplayConfig>;

const OverlayRef = { instance: choice('variables.overlayOptions').describe('Which overlay') };
const OverlayStepResult = Result(z.object({}), [overlayNotFound, lookNotFound]);

export const variablesContract = defineContract({
  id: 'variables',
  // Must equal the package.json version.
  version: '1.0.0',

  events: {
    /** A flow or a widget showed, hid or restyled an overlay instance. */
    overlayChanged: {
      schema: z.object({ instance: z.string(), shown: z.boolean(), look: z.string().nullable() }),
      expose: ['panel', 'overlay'],
    },
  },

  rpc: {
    /** As configured until a flow or widget changes it; a null look = the default look. */
    overlayState: {
      kind: 'query',
      input: z.object({ instance: z.string() }),
      output: z.object({ shown: z.boolean().nullable(), look: z.string().nullable() }),
      expose: { panel: 'mod', overlay: true },
    },
    /** Global variables, for pickers. */
    variableOptions: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    /** The display overlay's instances, for pickers. */
    overlayOptions: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    /** Manual flows the caller may run, for pickers. */
    flowOptions: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    showOverlay: {
      input: z.object({
        ...OverlayRef,
        look: z.string().max(30).optional().describe('Look to show it in (optional)'),
      }),
      output: OverlayStepResult,
      expose: { panel: 'mod' },
      flow: { label: 'Show overlay', description: 'Shows a Variable display overlay' },
    },
    hideOverlay: {
      input: z.object(OverlayRef),
      output: OverlayStepResult,
      expose: { panel: 'mod' },
      flow: { label: 'Hide overlay', description: 'Hides a Variable display overlay' },
    },
    switchLook: {
      input: z.object({ ...OverlayRef, look: z.string().max(30).describe('Look name') }),
      output: OverlayStepResult,
      expose: { panel: 'mod' },
      flow: { label: 'Switch overlay look' },
    },
  },

  widgets: {
    value: {
      config: z.object({
        variable: choice('variables.variableOptions').describe('Which variable'),
        plus: z.boolean().default(false).describe('+ button'),
        minus: z.boolean().default(false).describe('- button'),
        set: z.boolean().default(false).describe('Set... button'),
        reset: z.boolean().default(false).describe('Reset button'),
        amount: z.number().int().min(1).max(1000).default(1).describe('How much + and - change.'),
        overlay: choice('variables.overlayOptions')
          .optional()
          .describe('Show/Hide button for this overlay'),
      }),
    },
    'run-flow': {
      config: z.object({
        flow: choice('variables.flowOptions').describe('Which manual flow'),
        label: z.string().max(40).default('').describe('Button text (default: the flow name)'),
        confirm: z.boolean().default(false).describe('Ask before running'),
      }),
    },
  },

  overlays: {
    display: {
      dependencies: [coreContract],
      config: DisplayConfig,
      events: ['variables.overlayChanged', 'core.variableChanged'],
      rpc: ['variables.overlayState', 'core.variableValues'],
    },
  },
});
