// @vitest-environment jsdom
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import { DisplayConfig } from '../src/contract.ts';
import overlay from '../src/overlays/display.tsx';
import { subGoal } from './component/fixtures.ts';

const Display = overlay.component;
const SUB_GOAL = { ...subGoal, name: 'Sub goal' };

const config = (overrides: Record<string, unknown> = {}) =>
  DisplayConfig.parse({
    variable: 'v1',
    component: 'component:sg',
    bindings: {
      g: { kind: 'variable', variable: 'v2' },
      h: { kind: 'fixed', value: 'Daily subs (eating a chili)' },
    },
    startsShown: true,
    ...overrides,
  });

type Ui = ReturnType<typeof renderPluginUi>;

/** Renders and answers the component, the state and the values (7 of 10 unless given). */
async function show(
  options: { preview?: boolean; mode?: string | null; current?: number; cfg?: DisplayConfig } = {},
): Promise<Ui> {
  const ui = renderPluginUi(
    <Display config={options.cfg ?? config()} instanceId="o1" preview={options.preview ?? false} />,
  );
  await waitFor(() => {
    expect(ui.server.calls('variables.component')).toHaveLength(1);
    expect(ui.server.calls('variables.overlayState')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('variables.component', SUB_GOAL);
    ui.server.answer('variables.overlayState', { shown: null, mode: options.mode ?? null });
  });
  await waitFor(() => {
    expect(
      ui.server.calls('core.variableValues').some((call) => {
        const { ids } = call.input as { ids: string[] };
        return ids.includes('v2');
      }),
    ).toBe(true);
  });
  act(() => {
    ui.server.answer('core.variableValues', {
      v1: { name: 'subsToday', value: options.current ?? 7 },
      v2: { name: 'subGoal', value: 10 },
    });
  });
  // Let the answers land: an event during a first fetch refetches instead of patching.
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  return ui;
}

const shadow = () => document.querySelector('[data-testid="component-frame"]')?.shadowRoot;
const root = () => shadow()?.querySelector<HTMLElement>('.pb-root');
const count = () => shadow()?.querySelector('.count')?.textContent;

const changeVariable = (ui: Ui, variable: string, name: string, value: number) => {
  act(() => {
    ui.server.emit('core.variableChanged', { variable, name, value, previous: 0 });
  });
};

afterEach(() => {
  vi.useRealTimers();
});

describe('display overlay', () => {
  it('renders the bound values live', async () => {
    const ui = await show();
    await waitFor(() => {
      expect(count()).toBe('7 : 10');
    });
    expect(shadow()?.querySelector('p')?.textContent).toBe('Daily subs (eating a chili)');
    expect(root()?.style.getPropertyValue('--goal')).toBe('10');
    changeVariable(ui, 'v1', 'subsToday', 8);
    await waitFor(() => {
      expect(count()).toBe('8 : 10');
    });
  });

  it('applies the reached mode by condition', async () => {
    const ui = await show({ current: 10 });
    await waitFor(() => {
      expect(root()?.dataset.mode).toBe('reached');
    });
    changeVariable(ui, 'v2', 'subGoal', 15);
    await waitFor(() => {
      expect(root()?.dataset.mode).toBe('normal');
    });
  });

  it('a held mode wins over a true condition', async () => {
    const ui = await show({ current: 10, mode: 'hype' });
    await waitFor(() => {
      expect(root()?.dataset.mode).toBe('hype');
    });
    act(() => {
      ui.server.emit('variables.overlayChanged', { instance: 'o1', shown: true, mode: null });
    });
    await waitFor(() => {
      expect(root()?.dataset.mode).toBe('reached');
    });
  });

  it('first values are not a change', async () => {
    const ui = await show();
    await waitFor(() => {
      expect(count()).toBe('7 : 10');
    });
    expect(root()?.hasAttribute('data-changed')).toBe(false);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    changeVariable(ui, 'v1', 'subsToday', 8);
    await waitFor(() => {
      expect(root()?.dataset.changed).toBe('current');
    });
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(root()?.hasAttribute('data-changed')).toBe(false);
  });

  it('shows and hides with the entering and leaving states', async () => {
    const ui = await show({ cfg: config({ startsShown: false }) });
    expect(root()).toBeUndefined();
    act(() => {
      ui.server.emit('variables.overlayChanged', { instance: 'o1', shown: true, mode: null });
    });
    await waitFor(() => {
      expect(root()?.dataset.state).toBe('shown');
    });
    act(() => {
      ui.server.emit('variables.overlayChanged', { instance: 'o1', shown: false, mode: null });
    });
    await waitFor(() => {
      expect(root()).toBeUndefined();
    });
  });

  it('the preview follows the conditions and ignores holds', async () => {
    await show({ preview: true, current: 10, mode: 'hype', cfg: config({ startsShown: false }) });
    await waitFor(() => {
      expect(root()?.dataset.mode).toBe('reached');
    });
  });
});
