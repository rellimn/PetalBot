/**
 * The Variable display overlay: a variable with its label (or a template over variables), in one
 * of its style's looks, shown and hidden by flows (and the Variable widget).
 *
 * CSS hooks for a look's own CSS: the root `.pb-display` carries `data-state` (`entering`, `shown`,
 * `leaving`), `data-look`, `data-size` and, for 600 ms after a value changes, `data-changed`;
 * `--value` is the first number variable, `--var-<name>` each number variable; the parts are
 * `.pb-label` (only without a template) and `.pb-value`. Hiding waits for the root's animations
 * (at most 3 s).
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { parseTemplate, renderTemplate } from '@petalbot/flows';
import {
  createOverlayClient,
  defineOverlay,
  type OverlayConfig,
  type OverlayProps,
} from '@petalbot/ui-sdk';
import { variablesContract, type Look, type Style } from '../contract.ts';
import { effectiveLook } from '../presets.ts';
import { variableIdsOf } from '../template.ts';
import { waitForAnimations } from './animations.ts';
import styles from './display.module.css';

const display = createOverlayClient(variablesContract, 'display', {
  queries: {
    'core.variableValues': {
      update: {
        'core.variableChanged': (data, event) =>
          Object.hasOwn(data, event.payload.variable)
            ? {
                ...data,
                [event.payload.variable]: { name: event.payload.name, value: event.payload.value },
              }
            : data,
      },
    },
    'variables.style': { refreshOn: ['variables.stylesChanged'] },
    'variables.overlayState': {
      update: {
        'variables.overlayChanged': (data, event, input) =>
          event.payload.instance === input.instance
            ? { shown: event.payload.shown, look: event.payload.look }
            : data,
      },
    },
  },
});

/** At most this long for an entrance or exit animation. */
const ANIMATION_CAP_MS = 3000;
const CHANGED_MS = 600;

type Phase = 'hidden' | 'entering' | 'shown' | 'leaving';
type Config = OverlayConfig<typeof variablesContract, 'display'>;

/** Walks hidden -> entering -> shown -> leaving -> hidden, following `wanted`. */
function usePhase(wanted: boolean, root: React.RefObject<HTMLDivElement | null>): Phase {
  const [phase, setPhase] = useState<Phase>('hidden');
  const [last, setLast] = useState(false);
  // Adjusted during render (not in an effect) when `wanted` flips.
  if (wanted !== last) {
    setLast(wanted);
    setPhase((current) =>
      wanted
        ? current === 'hidden' || current === 'leaving'
          ? 'entering'
          : current
        : current === 'entering' || current === 'shown'
          ? 'leaving'
          : current,
    );
  }
  useEffect(() => {
    if (phase !== 'entering' && phase !== 'leaving') return undefined;
    let cancelled = false;
    const element = root.current;
    const settle = () => {
      if (!cancelled) setPhase(phase === 'entering' ? 'shown' : 'hidden');
    };
    void (element === null ? Promise.resolve() : waitForAnimations(element, ANIMATION_CAP_MS)).then(
      settle,
    );
    return () => {
      cancelled = true;
    };
  }, [phase, root]);
  return phase;
}

/**
 * True for a moment after `text` changes. `undefined` while the values load: the first values
 * are not a change, so a celebration doesn't play every time OBS loads the source.
 */
function useChanged(text: string | undefined): boolean {
  const [shownText, setShownText] = useState(text);
  const [changed, setChanged] = useState(false);
  if (text !== shownText) {
    setShownText(text);
    if (shownText !== undefined && text !== undefined) setChanged(true);
  }
  useEffect(() => {
    if (!changed) return undefined;
    const timer = setTimeout(() => {
      setChanged(false);
    }, CHANGED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [changed, shownText]);
  return changed;
}

/** Inline styles for the look's filled fields only: empty ones follow the theme and Size. */
function styleOf(look: Look, numbers: readonly (readonly [string, number])[]): CSSProperties {
  const style: Record<string, string> = {};
  if (look.size !== null) style.fontSize = `${String(look.size)}px`;
  if (look.radius !== null) style.borderRadius = `${String(look.radius)}px`;
  if (look.color !== '') style.color = look.color;
  if (look.font !== '') style.fontFamily = look.font;
  if (look.backdrop !== '') style.backgroundColor = look.backdrop;
  if (look.image !== '') style.backgroundImage = `url(${JSON.stringify(look.image)})`;
  const first = numbers[0];
  if (first !== undefined) style['--value'] = String(first[1]);
  for (const [name, value] of numbers) style[`--var-${name}`] = String(value);
  return style;
}

function Display({ config, instanceId, preview }: OverlayProps<Config>) {
  // Without a template: the label and the variable's value, formatted as in templates.
  const template = config.template === '' ? `{vars.#${config.variable}}` : config.template;
  const ids = variableIdsOf(template);
  const values = display.core.variableValues.useQuery({ ids });
  const state = display.variables.overlayState.useQuery({ instance: instanceId });
  // Presets and saved styles come from the server (live); custom looks from the config.
  const styleQuery = display.variables.style.useQuery({ ref: config.style });
  const style: Style | undefined =
    styleQuery.data === undefined
      ? undefined
      : (styleQuery.data ?? { looks: config.looks, defaultLook: config.defaultLook });
  const root = useRef<HTMLDivElement>(null);
  const loaded = values.data !== undefined && state.data !== undefined && style !== undefined;
  const wanted = loaded && (preview || (state.data.shown ?? config.startsShown));
  const phase = usePhase(wanted, root);

  const parsed = parseTemplate(template);
  const known = values.data ?? {};
  const text = parsed.ok
    ? renderTemplate(parsed.template, (expr) => {
        const entry = known[expr.path[1]?.slice(1) ?? ''];
        return entry === undefined
          ? { ok: false, missing: true }
          : { ok: true, value: entry.value };
      }).text
    : '';
  const changed = useChanged(loaded ? text : undefined);
  if (phase === 'hidden' || style === undefined) return null;

  const look = effectiveLook(style, preview ? undefined : (state.data?.look ?? undefined));
  const label =
    config.label.trim() === '' ? (known[config.variable]?.name ?? '') : config.label.trim();
  const numbers = ids.flatMap((id) => {
    const entry = known[id];
    return typeof entry?.value === 'number' ? [[entry.name, entry.value] as const] : [];
  });
  return (
    <>
      {look.css === '' ? null : <style>{look.css}</style>}
      <div
        ref={root}
        className={`pb-display ${styles.display ?? ''}`}
        data-state={phase}
        data-look={look.name}
        data-size={config.size}
        data-changed={changed ? '' : undefined}
        style={styleOf(look, numbers)}
      >
        {config.template === '' ? <span className="pb-label">{label}</span> : null}
        <span className="pb-value">{text}</span>
      </div>
    </>
  );
}

export default defineOverlay(variablesContract, 'display', { component: Display });
