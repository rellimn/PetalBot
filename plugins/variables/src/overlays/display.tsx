/**
 * The Variable display overlay: its component with the bound values, in the mode a flow holds or
 * its conditions pick, shown and hidden by flows (and the Variable widget).
 *
 * CSS hooks for a component's CSS: the root `.pb-root` carries `data-mode`, `data-state`
 * (`entering`, `shown`, `leaving`) and, for 600 ms after values change, `data-changed` with the
 * changed slot names (`[data-changed~='current']`); each number slot is `--<name>` on the root.
 * Hiding waits for the root's animations (at most 3 s).
 */
import { useEffect, useRef, useState } from 'react';
import {
  createOverlayClient,
  defineOverlay,
  type OverlayConfig,
  type OverlayProps,
} from '@petalbot/ui-sdk';
import { slotValues, variableIdsOf } from '../bindings.ts';
import { ComponentFrame, activeMode, type SlotValues } from '../component/index.ts';
import { variablesContract } from '../contract.ts';
import { waitForAnimations } from './animations.ts';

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
    'variables.component': { refreshOn: ['variables.componentsChanged'] },
    'variables.overlayState': {
      update: {
        'variables.overlayChanged': (data, event, input) =>
          event.payload.instance === input.instance
            ? { shown: event.payload.shown, mode: event.payload.mode }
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
function usePhase(wanted: boolean, root: React.RefObject<HTMLElement | null>): Phase {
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

const NO_CHANGES: readonly string[] = [];

/**
 * The slot names whose value just changed, for a moment. `undefined` while the values load: the
 * first values are not a change, so a celebration doesn't play every time OBS loads the source.
 */
function useChangedSlots(values: SlotValues | undefined): readonly string[] {
  const [shown, setShown] = useState(values);
  const [changed, setChanged] = useState(NO_CHANGES);
  const key = values === undefined ? undefined : JSON.stringify(values);
  const shownKey = shown === undefined ? undefined : JSON.stringify(shown);
  if (key !== shownKey) {
    setShown(values);
    if (shown !== undefined && values !== undefined) {
      setChanged(
        Object.keys({ ...shown, ...values }).filter((name) => shown[name] !== values[name]),
      );
    }
  }
  useEffect(() => {
    if (changed.length === 0) return undefined;
    const timer = setTimeout(() => {
      setChanged(NO_CHANGES);
    }, CHANGED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [changed]);
  return changed;
}

function Display({ config, instanceId, preview }: OverlayProps<Config>) {
  const component = display.variables.component.useQuery({ ref: config.component }).data;
  const ids = component === undefined ? [config.variable] : variableIdsOf(config, component);
  const known = display.core.variableValues.useQuery({ ids }).data;
  const state = display.variables.overlayState.useQuery({ instance: instanceId }).data;
  const root = useRef<HTMLElement | null>(null);
  const values =
    component === undefined || known === undefined
      ? undefined
      : slotValues(config, component, known);
  const loaded = values !== undefined && state !== undefined;
  const wanted = loaded && (preview || (state.shown ?? config.startsShown));
  const phase = usePhase(wanted, root);
  const changed = useChangedSlots(loaded ? values : undefined);
  if (phase === 'hidden' || component === undefined || values === undefined) return null;

  // The panel's preview shows what the conditions pick, never a flow's hold.
  const mode = activeMode(component, values, preview ? null : (state?.mode ?? null));
  return (
    <ComponentFrame
      markup={component.markup}
      css={component.css}
      slots={component.slots}
      values={values}
      state={{ mode, state: phase, changed }}
      onRoot={(element) => {
        root.current = element;
      }}
    />
  );
}

export default defineOverlay(variablesContract, 'display', { component: Display });
