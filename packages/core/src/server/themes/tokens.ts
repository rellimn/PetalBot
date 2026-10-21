/**
 * Stream theme tokens: the fixed set every theme has (built-in overlays rely on it only) and the
 * schemas for owner-defined themes, own tokens and per-overlay settings. Overlays read a token
 * `name` as the CSS custom property `--theme-<name>`.
 */
import { z } from 'zod';

export const TokenKind = z.enum(['color', 'size', 'font', 'other']);
export type TokenKind = z.output<typeof TokenKind>;

export type TokenGroup = 'colors' | 'fonts' | 'sizes' | 'spacing' | 'radius';

export interface FixedToken {
  readonly name: string;
  readonly group: TokenGroup;
  readonly kind: TokenKind;
}

export const BUILT_IN_THEME_ID = 'petal';
export const BUILT_IN_THEME_NAME = 'Petal';
export const MAX_THEMES = 20;
export const MAX_OWN_TOKENS = 50;

const FONT_BODY =
  "'Nunito Sans Variable', 'Nunito Sans', system-ui, -apple-system, 'Segoe UI', sans-serif";
const FONT_DISPLAY =
  "'Nunito Sans Display', 'Nunito Sans', system-ui, -apple-system, 'Segoe UI', sans-serif";

/** The fixed tokens with the built-in theme's values (the panel's rose / comfortable look). */
const FIXED: readonly (FixedToken & { readonly value: string })[] = [
  { name: 'text', group: 'colors', kind: 'color', value: '#f1e8f0' },
  { name: 'text-muted', group: 'colors', kind: 'color', value: '#b6a4b4' },
  { name: 'surface', group: 'colors', kind: 'color', value: '#251d29' },
  { name: 'accent', group: 'colors', kind: 'color', value: '#f49ac1' },
  { name: 'on-accent', group: 'colors', kind: 'color', value: '#17121a' },
  { name: 'success', group: 'colors', kind: 'color', value: '#8fd694' },
  { name: 'warning', group: 'colors', kind: 'color', value: '#f2c46d' },
  { name: 'danger', group: 'colors', kind: 'color', value: '#f07a7a' },
  { name: 'font-body', group: 'fonts', kind: 'font', value: FONT_BODY },
  { name: 'font-display', group: 'fonts', kind: 'font', value: FONT_DISPLAY },
  { name: 'weight-regular', group: 'fonts', kind: 'other', value: '400' },
  { name: 'weight-medium', group: 'fonts', kind: 'other', value: '600' },
  { name: 'weight-bold', group: 'fonts', kind: 'other', value: '800' },
  { name: 'line-height', group: 'fonts', kind: 'other', value: '1.45' },
  { name: 'size-sm', group: 'sizes', kind: 'size', value: '13px' },
  { name: 'size', group: 'sizes', kind: 'size', value: '15px' },
  { name: 'size-lg', group: 'sizes', kind: 'size', value: '17px' },
  { name: 'size-xl', group: 'sizes', kind: 'size', value: '27px' },
  { name: 'space-1', group: 'spacing', kind: 'size', value: '4px' },
  { name: 'space-2', group: 'spacing', kind: 'size', value: '8px' },
  { name: 'space-3', group: 'spacing', kind: 'size', value: '12px' },
  { name: 'space-4', group: 'spacing', kind: 'size', value: '16px' },
  { name: 'space-5', group: 'spacing', kind: 'size', value: '24px' },
  { name: 'radius-sm', group: 'radius', kind: 'size', value: '4px' },
  { name: 'radius', group: 'radius', kind: 'size', value: '6px' },
  { name: 'radius-lg', group: 'radius', kind: 'size', value: '8px' },
];

export const FIXED_TOKENS: readonly FixedToken[] = FIXED.map(({ name, group, kind }) => ({
  name,
  group,
  kind,
}));

export const BUILT_IN_VALUES: Readonly<Record<string, string>> = Object.fromEntries(
  FIXED.map((token) => [token.name, token.value]),
);

export const isFixedToken = (name: string): boolean => Object.hasOwn(BUILT_IN_VALUES, name);

export const ThemeName = z.string().trim().min(1).max(40);

export const OwnTokenName = z
  .string()
  .regex(
    /^[a-z][a-z0-9-]{0,29}$/,
    'Use lowercase letters, digits and dashes, starting with a letter',
  )
  .refine((name) => !isFixedToken(name), 'This name belongs to a built-in token');

export const TokenValue = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^;{}]*$/, 'A value cannot contain ; { or }');

export const OwnToken = z.object({ name: OwnTokenName, kind: TokenKind, value: TokenValue });
export type OwnToken = z.output<typeof OwnToken>;

/** An overlay's theme: the active one (`pinned: null`) or a pinned one, plus token overrides. */
export const InstanceTheme = z.object({
  pinned: z.string().nullable(),
  overrides: z.record(z.string(), TokenValue),
});
export type InstanceTheme = z.output<typeof InstanceTheme>;
