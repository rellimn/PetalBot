// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import { DisplayConfig } from '../src/contract.ts';
import { waitForAnimations } from '../src/overlays/animations.ts';
import overlay from '../src/overlays/display.tsx';

const Display = overlay.component;

const config = (overrides: Record<string, unknown> = {}) =>
  DisplayConfig.parse({
    template: '{vars.#H} hydrates',
    looks: [{ name: 'Normal' }, { name: 'Celebrate', css: '.pb-value { color: gold; }' }],
    ...overrides,
  });

async function show(cfg = config({ startsShown: true }), preview = false) {
  const ui = renderPluginUi(<Display config={cfg} instanceId="o1" preview={preview} />);
  await waitFor(() => {
    expect(ui.server.calls('variables.overlayState')).toHaveLength(1);
    expect(ui.server.calls('core.variableValues')).toHaveLength(1);
  });
  expect(ui.server.calls('core.variableValues')[0]).toMatchObject({ input: { ids: ['H'] } });
  act(() => {
    ui.server.answer('variables.overlayState', { shown: null, look: null });
    ui.server.answer('core.variableValues', { H: { name: 'hydrate', value: 99 } });
  });
  // Let the answers land: an event during a first fetch refetches instead of patching.
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  return ui;
}

const root = () => document.querySelector<HTMLElement>('.pb-display');

afterEach(() => {
  vi.useRealTimers();
});

describe('display overlay', () => {
  it('renders the template live', async () => {
    const { server } = await show();
    expect(await screen.findByText('99 hydrates')).toBeTruthy();
    expect(root()?.style.getPropertyValue('--value')).toBe('99');
    expect(root()?.style.getPropertyValue('--var-hydrate')).toBe('99');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    act(() => {
      server.emit('core.variableChanged', {
        variable: 'H',
        name: 'hydrate',
        value: 100,
        previous: 99,
      });
    });
    expect(await screen.findByText('100 hydrates')).toBeTruthy();
    expect(root()?.hasAttribute('data-changed')).toBe(true);
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(root()?.hasAttribute('data-changed')).toBe(false);
  });

  it("doesn't mark the first values as changed", async () => {
    await show();
    expect(await screen.findByText('99 hydrates')).toBeTruthy();
    expect(root()?.hasAttribute('data-changed')).toBe(false);
  });

  it('starts hidden and follows show and hide', async () => {
    const { server } = await show(config());
    expect(root()).toBeNull();
    act(() => {
      server.emit('variables.overlayChanged', { instance: 'o1', shown: true, look: 'Celebrate' });
    });
    await waitFor(() => {
      expect(root()?.dataset.state).toBe('shown');
    });
    expect(root()?.dataset.look).toBe('Celebrate');
    expect(document.querySelector('style')?.textContent).toBe('.pb-value { color: gold; }');
    act(() => {
      server.emit('variables.overlayChanged', { instance: 'o2', shown: false, look: null });
    });
    expect(root()?.dataset.state).toBe('shown');
    act(() => {
      server.emit('variables.overlayChanged', { instance: 'o1', shown: false, look: 'Celebrate' });
    });
    await waitFor(() => {
      expect(root()).toBeNull();
    });
  });

  it('follows the last command during transitions', async () => {
    const { server } = await show(config());
    const send = (shown: boolean) => {
      server.emit('variables.overlayChanged', { instance: 'o1', shown, look: null });
    };
    act(() => {
      send(true);
      send(false);
      send(true);
    });
    await waitFor(() => {
      expect(root()?.dataset.state).toBe('shown');
    });
    act(() => {
      send(false);
      send(true);
      send(false);
    });
    await waitFor(() => {
      expect(root()).toBeNull();
    });
  });

  it('renders a deleted variable as empty', async () => {
    const ui = renderPluginUi(
      <Display config={config({ startsShown: true })} instanceId="o1" preview={false} />,
    );
    await waitFor(() => {
      expect(ui.server.calls('core.variableValues')).toHaveLength(1);
    });
    act(() => {
      ui.server.answer('variables.overlayState', { shown: null, look: null });
      ui.server.answer('core.variableValues', {});
    });
    await waitFor(() => {
      expect(root()?.textContent).toBe(' hydrates');
    });
  });

  it('keeps showing a renamed variable', async () => {
    const ui = renderPluginUi(
      <Display config={config({ startsShown: true })} instanceId="o1" preview={false} />,
    );
    await waitFor(() => {
      expect(ui.server.calls('core.variableValues')).toHaveLength(1);
    });
    act(() => {
      ui.server.answer('variables.overlayState', { shown: null, look: null });
      ui.server.answer('core.variableValues', { H: { name: 'water', value: 3 } });
    });
    expect(await screen.findByText('3 hydrates')).toBeTruthy();
    expect(root()?.style.getPropertyValue('--var-water')).toBe('3');
  });

  it('previews the default look shown', async () => {
    await show(config({ defaultLook: 'Celebrate' }), true);
    await waitFor(() => {
      expect(root()?.dataset.state).toBe('shown');
    });
    expect(root()?.dataset.look).toBe('Celebrate');
  });

  it('styles the root from the look', async () => {
    await show(
      config({
        startsShown: true,
        looks: [
          {
            name: 'Normal',
            font: 'Nunito',
            size: 30,
            color: '#ff0000',
            backdrop: '#000000',
            radius: 4,
          },
        ],
      }),
    );
    await waitFor(() => {
      expect(root()?.style.fontSize).toBe('30px');
    });
    expect(root()?.style.fontFamily).toBe('Nunito');
    expect(root()?.style.borderRadius).toBe('4px');
  });
});

describe('waitForAnimations', () => {
  it('waits for animations, at most the cap', async () => {
    vi.useFakeTimers();
    const never = { finished: new Promise(() => undefined) };
    const element = { getAnimations: () => [never] } as unknown as Element;
    let done = false;
    void waitForAnimations(element, 3000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('resolves at once without animations or without the API', async () => {
    await expect(
      waitForAnimations({ getAnimations: () => [] } as unknown as Element, 3000),
    ).resolves.toBeUndefined();
    await expect(waitForAnimations({} as Element, 3000)).resolves.toBeUndefined();
  });
});
