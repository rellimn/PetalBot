/**
 * What a component is: markup and CSS with typed slots, and modes that may carry a condition on
 * the slots. Plain data, checked here; nothing in it ever runs as code.
 */
import { z } from 'zod';

export const LIMITS = {
  markup: 20_000,
  css: 20_000,
  slots: 20,
  modes: 10,
  checks: 10,
  value: 200,
} as const;

/** Also a template path and a CSS custom property name (`--<name>`). */
export const SlotName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,29}$/, {
  message: 'Letters, digits and _, starting with a letter or _ (at most 30)',
});
/** Stable across renames: bindings and conditions refer to slots by id. */
export const SlotId = z.string().regex(/^[A-Za-z0-9]{1,16}$/);
export const SlotType = z.enum(['number', 'text']);

export const Slot = z.object({
  id: SlotId,
  name: SlotName,
  type: SlotType,
  /** The editor preview's value. */
  sample: z.string().max(LIMITS.value).default(''),
});
export type Slot = z.output<typeof Slot>;

/** Same meanings as the operators of flows' checks. */
export const MODE_OPERATORS = [
  'equals',
  'atLeast',
  'atMost',
  'greaterThan',
  'lessThan',
  'contains',
  'startsWith',
  'multipleOf',
  'isSet',
] as const;
export type ModeOperator = (typeof MODE_OPERATORS)[number];

/** `<slot> <op> <slot | fixed value>`; `isSet` has no right side. */
export const Check = z.object({
  slot: SlotId,
  op: z.enum(MODE_OPERATORS),
  right: z
    .union([z.object({ slot: SlotId }), z.object({ value: z.string().max(LIMITS.value) })])
    .optional(),
});
export type Check = z.output<typeof Check>;

/** "automatic" is what flows say to let the conditions decide again. */
export const AUTOMATIC = 'automatic';

export const ModeName = z
  .string()
  .trim()
  .min(1)
  .max(30)
  .refine((name) => name.toLowerCase() !== AUTOMATIC, {
    message: '"automatic" is reserved: flows use it to let the conditions decide',
  });

/** A mode applies while all its checks hold; without checks only when it's default or held. */
export const Mode = z.object({
  name: ModeName,
  when: z.array(Check).max(LIMITS.checks).default([]),
});
export type Mode = z.output<typeof Mode>;

/** Plain object (no refinements), so other schemas can `.extend` it before refining. */
export const ComponentFields = z.object({
  markup: z.string().max(LIMITS.markup),
  css: z.string().max(LIMITS.css),
  slots: z.array(Slot).max(LIMITS.slots),
  modes: z.array(Mode).min(1).max(LIMITS.modes),
  defaultMode: ModeName,
});
type Fields = z.output<typeof ComponentFields>;

const duplicate = (values: readonly string[]) =>
  values.find((value, index) => values.indexOf(value) !== index);

/** Unique slot ids and names, unique mode names (case-insensitive), a default mode it has. */
export function refineComponent<S extends z.ZodType<Fields>>(schema: S): S {
  return schema.superRefine((component, ctx) => {
    const slotIds = duplicate(component.slots.map((slot) => slot.id));
    if (slotIds !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['slots'], message: 'Each slot needs its own id' });
    }
    const slotName = duplicate(component.slots.map((slot) => slot.name));
    if (slotName !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['slots'],
        message: `There are two slots named "${slotName}"`,
      });
    }
    const modeNames = component.modes.map((mode) => mode.name.toLowerCase());
    const modeName = duplicate(modeNames);
    if (modeName !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['modes'],
        message: `There are two modes named "${modeName}"`,
      });
    }
    if (!modeNames.includes(component.defaultMode.toLowerCase())) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultMode'],
        message: 'The default mode must be one of the modes',
      });
    }
  });
}

export const ComponentBody = refineComponent(ComponentFields);
export type ComponentBody = z.output<typeof ComponentBody>;

export const ComponentName = z.string().trim().min(1).max(40);
export const SavedComponent = refineComponent(ComponentFields.extend({ name: ComponentName }));
export type SavedComponent = z.output<typeof SavedComponent>;

/** A component as a file to share; it holds no bindings. */
export const ExportFile = z.object({
  format: z.literal('petalbot-component'),
  version: z.literal(1),
  component: SavedComponent,
});

/** Values by slot name, as the renderer and the conditions get them. */
export type SlotValues = Readonly<Record<string, string | number | boolean | undefined>>;
