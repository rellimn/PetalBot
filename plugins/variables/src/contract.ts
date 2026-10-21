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
export const styleNotFound = defineFailure({
  code: 'style-not-found',
  reason: 'not-found',
  details: z.object({ style: z.string() }),
});
export const styleNameTaken = defineFailure({
  code: 'style-name-taken',
  reason: 'custom',
  details: z.object({ name: z.string() }),
});
export const tooManyStyles = defineFailure({
  code: 'too-many-styles',
  reason: 'custom',
  details: z.object({}),
});
/** The message names the overlays that use it. */
export const styleInUse = defineFailure({
  code: 'style-in-use',
  reason: 'custom',
  details: z.object({ style: z.string(), overlays: z.array(z.string()) }),
});

const LookName = z.string().trim().min(1).max(30);

/**
 * One way the display can look; flows switch between them by name. Empty fields set no inline
 * style: the overlay host's theme, the Size choice and the look's CSS apply.
 */
export const Look = z.object({
  name: LookName,
  /** CSS font-family; empty = the theme's. */
  font: z.string().max(100).default(''),
  /** Font size in px; null = from the Size choice. */
  size: z.number().int().min(8).max(400).nullable().default(null),
  /** CSS color of the text; empty = the theme's. */
  color: z.string().max(40).default(''),
  /** CSS color behind the text; empty = the theme's (or the look's CSS). */
  backdrop: z.string().max(40).default(''),
  /** Corner radius of the backdrop in px; null = the theme's. */
  radius: z.number().int().min(0).max(200).nullable().default(null),
  /** Backdrop image URL; empty = none. */
  image: z.union([z.url(), z.literal('')]).default(''),
  /** Extra CSS, active while this look is. */
  css: z.string().max(20_000).default(''),
});
export type Look = z.output<typeof Look>;
export type LookInput = z.input<typeof Look>;

export const Looks = z
  .array(Look)
  .min(1)
  .max(10)
  .refine((looks) => new Set(looks.map((look) => look.name)).size === looks.length, {
    message: 'Each look needs its own name',
  });

/** A set of named looks with a default look; overlays share whole styles. */
export const Style = z.object({ looks: Looks, defaultLook: LookName });
export type Style = z.output<typeof Style>;

export const StyleName = z.string().trim().min(1).max(40);

/** Which style an overlay uses: a built-in preset, a saved style, or its own looks. */
export const StyleRef = z.string().regex(/^(custom|preset:[a-z0-9-]+|style:[A-Za-z0-9-]+)$/);

/** A style saved to share between overlays. */
export const SavedStyle = z.object({ name: StyleName, looks: Looks, defaultLook: LookName });
export type SavedStyle = z.output<typeof SavedStyle>;

export const MAX_STYLES = 50;
/** Saved styles by id. */
export const SavedStyles = z
  .record(z.string(), SavedStyle)
  .refine((styles) => Object.keys(styles).length <= MAX_STYLES, {
    message: `At most ${String(MAX_STYLES)} styles`,
  });

export const DisplaySize = z.enum(['small', 'medium', 'large']);

export const DisplayConfig = z.object({
  variable: choice('variables.variableOptions').describe('The variable to show'),
  /** Shown before the value; empty = the variable's name. */
  label: z.string().max(40).default(''),
  size: DisplaySize.default('medium'),
  startsShown: z.boolean().default(false),
  style: StyleRef.default('preset:counter'),
  /** Replaces label and value: a template over variables, stored with ids (`{vars.#<id>}`). */
  template: z.string().max(500).default(''),
  /** The overlay's own looks, used when `style` is `custom`. */
  looks: Looks.prefault([{ name: 'Normal' }]),
  /** The look shown unless a flow switches it; falls back to the first look. */
  defaultLook: LookName.default('Normal'),
});
export type DisplayConfig = z.output<typeof DisplayConfig>;

const OverlayRef = { instance: choice('variables.overlayOptions').describe('Which overlay') };
/** `look`: the look the overlay is in now (a look its style lacks falls back to the default). */
const OverlayStepResult = Result(z.object({ look: z.string() }), [overlayNotFound]);
const StyleId = z.object({ id: z.string() });

export const variablesContract = defineContract({
  id: 'variables',
  // Must equal the package.json version.
  version: '2.0.0',

  events: {
    /** A flow or a widget showed, hid or restyled an overlay instance. */
    overlayChanged: {
      schema: z.object({ instance: z.string(), shown: z.boolean(), look: z.string().nullable() }),
      expose: ['panel', 'overlay'],
    },
    /** A saved style was created, changed, renamed or deleted. */
    stylesChanged: { schema: z.object({}), expose: ['panel', 'overlay'] },
  },

  rpc: {
    /** As configured until a flow or widget changes it; a null look = the default look. */
    overlayState: {
      kind: 'query',
      input: z.object({ instance: z.string() }),
      output: z.object({ shown: z.boolean().nullable(), look: z.string().nullable() }),
      expose: { panel: 'mod', overlay: true },
    },
    /** The looks of a preset or saved style (a missing one: the Counter preset); null for custom. */
    style: {
      kind: 'query',
      input: z.object({ ref: StyleRef }),
      output: Style.nullable(),
      expose: { panel: 'owner', overlay: true },
    },
    /** Saved styles by name, with the overlays that use them. */
    styles: {
      kind: 'query',
      output: z.array(
        SavedStyle.extend({
          id: z.string(),
          usedBy: z.array(z.object({ id: z.string(), name: z.string() })),
        }),
      ),
      expose: { panel: 'owner' },
    },
    createStyle: {
      input: SavedStyle,
      output: Result(StyleId, [styleNameTaken, tooManyStyles]),
      expose: { panel: 'owner' },
    },
    /** Changes a saved style's looks for every overlay that uses it. */
    updateStyle: {
      input: StyleId.extend({ looks: Looks, defaultLook: LookName }),
      output: Result(z.object({}), [styleNotFound]),
      expose: { panel: 'owner' },
    },
    renameStyle: {
      input: StyleId.extend({ name: StyleName }),
      output: Result(z.object({}), [styleNotFound, styleNameTaken]),
      expose: { panel: 'owner' },
    },
    /** Refused while an overlay uses it. */
    deleteStyle: {
      input: StyleId,
      output: Result(z.object({}), [styleNotFound, styleInUse]),
      expose: { panel: 'owner' },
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
      events: ['variables.overlayChanged', 'variables.stylesChanged', 'core.variableChanged'],
      rpc: ['variables.overlayState', 'variables.style', 'core.variableValues'],
    },
  },
});
