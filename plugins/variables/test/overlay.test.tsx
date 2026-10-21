// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import { DisplayConfig, type Style } from '../src/contract.ts';
import { waitForAnimations } from '../src/overlays/animations.ts';
import overlay from '../src/overlays/display.tsx';
import { PRESETS } from '../src/presets.ts';

const Display = overlay.component;
const COUNTER = PRESETS[0]?.style;

/** A custom style with a template, unless overridden. */
const config = (overrides: Record<string, unknown> = {}) =>
  DisplayConfig.parse({
    variable: 'H',
    style: 'custom',
    template: '{vars.#H} hydrates',
    looks: [{ name: 'Normal' }, { name: 'Celebrate', css: '.pb-value { color: gold; }' }],
    ...overrides,
  });

/** What the server answers for the config's style ref. */
const styleFor = (cfg: DisplayConfig): Style | null | undefined =>
  cfg.style === 'custom' ? null : COUNTER;

type Ui = ReturnType<typeof renderPluginUi>;

/** Renders and waits for the three first queries; answers the style and the state. */
async function render(cfg: DisplayConfig, preview = false, style = styleFor(cfg)): Promise<Ui> {
  const ui = renderPluginUi(<Display config={cfg} instanceId="o1" preview={preview} />);
  await waitFor(() => {
    expect(ui.server.calls('variables.overlayState')).toHaveLength(1);
    expect(ui.server.calls('variables.style')).toHaveLength(1);
    expect(ui.server.calls('core.variableValues')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('variables.style', style);
    ui.server.answer('variables.overlayState', { shown: null, look: null });
  });
  return ui;
}

async function show(cfg = config({ startsShown: true }), preview = false, style = styleFor(cfg)) {
  const ui = await render(cfg, preview, style);
  expect(ui.server.calls('core.variableValues')[0]).toMatchObject({ input: { ids: ['H'] } });
  act(() => {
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
    const ui = await render(config({ startsShown: true }));
    act(() => {
      ui.server.answer('core.variableValues', {});
    });
    await waitFor(() => {
      expect(root()?.textContent).toBe(' hydrates');
    });
  });

  it('keeps showing a renamed variable', async () => {
    const ui = await render(config({ startsShown: true }));
    act(() => {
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

  it('sets inline styles only for filled look fields', async () => {
    await show(config({ startsShown: true, looks: [{ name: 'Normal' }] }));
    await waitFor(() => {
      expect(root()?.dataset.state).toBe('shown');
    });
    const style = root()?.style;
    expect([
      style?.fontSize,
      style?.fontFamily,
      style?.color,
      style?.backgroundColor,
      style?.borderRadius,
    ]).toEqual(['', '', '', '', '']);
  });

  it('styles the root from filled look fields', async () => {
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

  it('shows label and value without a template', async () => {
    await show(DisplayConfig.parse({ variable: 'H', startsShown: true }));
    await waitFor(() => {
      expect(document.querySelector('.pb-value')?.textContent).toBe('99');
    });
    expect(document.querySelector('.pb-label')?.textContent).toBe('hydrate');
  });

  it('shows the label instead of the name when one is set', async () => {
    await show(DisplayConfig.parse({ variable: 'H', label: 'Hydrates', startsShown: true }));
    await waitFor(() => {
      expect(document.querySelector('.pb-label')?.textContent).toBe('Hydrates');
    });
  });

  it('shows the template as one value part', async () => {
    await show();
    await waitFor(() => {
      expect(document.querySelector('.pb-value')?.textContent).toBe('99 hydrates');
    });
    expect(document.querySelector('.pb-label')).toBeNull();
  });

  it('asks for the style by ref and applies its CSS', async () => {
    const { server } = await show(DisplayConfig.parse({ variable: 'H', startsShown: true }));
    expect(server.calls('variables.style')[0]).toMatchObject({ input: { ref: 'preset:counter' } });
    await waitFor(() => {
      expect(root()?.dataset.state).toBe('shown');
    });
    expect(document.querySelector('style')?.textContent).toContain('pb-bump');
    expect(root()?.dataset.size).toBe('medium');
    expect(root()?.dataset.look).toBe('Normal');
  });

  it('uses the default look for a look the style lacks', async () => {
    const { server } = await show(config());
    act(() => {
      server.emit('variables.overlayChanged', { instance: 'o1', shown: true, look: 'Gone' });
    });
    await waitFor(() => {
      expect(root()?.dataset.state).toBe('shown');
    });
    expect(root()?.dataset.look).toBe('Normal');
  });

  it('refetches the style on stylesChanged', async () => {
    const { server } = await show(
      DisplayConfig.parse({ variable: 'H', style: 'style:s1', startsShown: true }),
    );
    await waitFor(() => {
      expect(root()?.dataset.state).toBe('shown');
    });
    act(() => {
      server.emit('variables.stylesChanged', {});
    });
    await waitFor(() => {
      expect(server.calls('variables.style')).toHaveLength(2);
    });
    act(() => {
      server.answer('variables.style', {
        looks: [{ ...COUNTER?.looks[0], name: 'Normal', css: '.pb-value { color: gold; }' }],
        defaultLook: 'Normal',
      });
    });
    await waitFor(() => {
      expect(document.querySelector('style')?.textContent).toContain('gold');
    });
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
