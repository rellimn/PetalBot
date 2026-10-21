/**
 * Built-in styles and how an overlay's style is resolved. Presets ship with the plugin and can't
 * be edited, only copied; their looks leave every field empty (follow the theme and the Size
 * choice) and bring their own CSS, so a copy looks and behaves the same.
 */
import { Look, type DisplayConfig, type Style } from './contract.ts';

export interface Preset {
  readonly id: string;
  readonly name: string;
  readonly style: Style;
}

/** The counter overlay's card with low-key animations; uses the stream theme's `--theme-*` tokens. */
export const COUNTER_CSS = `.pb-display {
  margin: var(--theme-space-4);
  padding: var(--theme-space-3) var(--theme-space-4);
  border-radius: var(--theme-radius-lg);
  background: var(--theme-surface);
  color: var(--theme-text);
  font-variant-numeric: tabular-nums;
}
.pb-label {
  color: var(--theme-text-muted);
  font-weight: var(--theme-weight-medium);
}
.pb-value {
  display: inline-block;
  font-weight: var(--theme-weight-bold);
}
.pb-display[data-state='entering'] {
  animation: pb-enter 250ms ease-out;
}
.pb-display[data-state='leaving'] {
  animation: pb-leave 200ms ease-in forwards;
}
.pb-display[data-changed] .pb-value {
  animation: pb-bump 300ms ease-out;
}
@keyframes pb-enter {
  from {
    opacity: 0;
    transform: translateY(0.3em);
  }
}
@keyframes pb-leave {
  to {
    opacity: 0;
  }
}
@keyframes pb-bump {
  50% {
    transform: scale(1.08);
  }
}
`;

const COUNTER_LOOK = Look.parse({ name: 'Normal', css: COUNTER_CSS });

const COUNTER: Preset = {
  id: 'counter',
  name: 'Counter',
  style: { looks: [COUNTER_LOOK], defaultLook: 'Normal' },
};

export const PRESETS: readonly Preset[] = [COUNTER];

/** The preset a `preset:<id>` ref names. */
export function presetOf(ref: string): Preset | undefined {
  return ref.startsWith('preset:')
    ? PRESETS.find((preset) => `preset:${preset.id}` === ref)
    : undefined;
}

/** The saved style id of a `style:<id>` ref. */
export function savedIdOf(ref: string): string | undefined {
  return ref.startsWith('style:') ? ref.slice('style:'.length) : undefined;
}

/**
 * The style an overlay shows: its own looks for `custom`, else the preset or saved style. An
 * unknown preset or a saved style that is gone falls back to the Counter preset, so the overlay
 * still shows something.
 */
export function resolveStyle(
  config: Pick<DisplayConfig, 'style' | 'looks' | 'defaultLook'>,
  saved: Readonly<Record<string, Style>>,
): Style {
  if (config.style === 'custom') return { looks: config.looks, defaultLook: config.defaultLook };
  const id = savedIdOf(config.style);
  const found = id === undefined ? presetOf(config.style)?.style : saved[id];
  return found ?? COUNTER.style;
}

/** The look named `wanted` if the style has it, else its default look, else its first look. */
export function effectiveLook(style: Style, wanted: string | undefined): Look {
  const named = (name: string | undefined) => style.looks.find((look) => look.name === name);
  return named(wanted) ?? named(style.defaultLook) ?? style.looks[0] ?? COUNTER_LOOK;
}
