/**
 * Built-in components ship with the plugin and can't be changed, only copied. The Counter is the
 * counter overlay's card: the label and the value on the stream theme's surface, with a short
 * entrance, a fade on hide and a small bump when the value changes.
 */
import type { SavedComponent } from './component/schema.ts';

/** Uses the stream theme's `--theme-*` tokens. */
export const COUNTER_CSS = `.pb-root {
  display: inline-flex;
  align-items: baseline;
  gap: 0.4em;
  margin: var(--theme-space-4);
  padding: var(--theme-space-3) var(--theme-space-4);
  border-radius: var(--theme-radius-lg);
  background: var(--theme-surface);
  color: var(--theme-text);
  font-family: var(--theme-font-display);
  font-size: var(--theme-size-xl);
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}
.label {
  color: var(--theme-text-muted);
  font-weight: var(--theme-weight-medium);
}
.value {
  display: inline-block;
  font-weight: var(--theme-weight-bold);
}
.pb-root[data-state='entering'] {
  animation: pb-enter 250ms ease-out;
}
.pb-root[data-state='leaving'] {
  animation: pb-leave 200ms ease-in forwards;
}
.pb-root[data-changed~='value'] .value {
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

const COUNTER: SavedComponent = {
  name: 'Counter',
  markup: '<span class="label">{label}</span> <span class="value">{value}</span>',
  css: COUNTER_CSS,
  slots: [
    { id: 'label', name: 'label', type: 'text', sample: 'Deaths' },
    { id: 'value', name: 'value', type: 'number', sample: '12' },
  ],
  modes: [{ name: 'normal', when: [] }],
  defaultMode: 'normal',
};

export const COUNTER_REF = 'builtin:counter';

export const BUILTINS: readonly { readonly ref: string; readonly component: SavedComponent }[] = [
  { ref: COUNTER_REF, component: COUNTER },
];

export const isBuiltin = (ref: string): boolean => ref.startsWith('builtin:');

/** The built-in component a `builtin:<id>` ref names. */
export function builtinOf(ref: string): SavedComponent | undefined {
  return BUILTINS.find((builtin) => builtin.ref === ref)?.component;
}

/** The Counter: what an overlay shows when its component is gone. */
export const FALLBACK: SavedComponent = COUNTER;
