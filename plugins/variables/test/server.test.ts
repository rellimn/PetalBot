/**
 * Server tests: overlay visibility, the flow steps and the pickers, against a fake core.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness } from '@petalbot/testing';
import { Look } from '../src/contract.ts';
import { PRESETS } from '../src/presets.ts';
import variables from '../src/server.ts';

const display = (id: string, name: string, looks: string[] = ['Normal', 'Celebrate']) => ({
  id,
  name,
  overlay: 'display',
  config: {
    variable: 'v1',
    style: 'custom',
    looks: looks.map((look) => ({ name: look })),
    defaultLook: looks[0],
  } as Record<string, unknown>,
});
const using = (id: string, name: string, config: Record<string, unknown>) => ({
  id,
  name,
  overlay: 'display',
  config,
});

const INSTANCES = [
  display('o1', 'Hydrate'),
  display('o2', 'Deaths', ['Plain']),
  using('o3', 'Always', { variable: 'v1', startsShown: true }),
  using('o4', 'Preset', { variable: 'v1' }),
];
let instances = INSTANCES;

beforeEach(() => {
  instances = INSTANCES;
});

const styleEvents = (harness: { events: readonly { name: string }[] }) =>
  harness.events.filter((event) => event.name === 'variables.stylesChanged').length;
const created = (result: unknown) => {
  const { id } = result as { id: string };
  return id;
};
const Normal = Look.parse({ name: 'Normal' });
const Pop = Look.parse({ name: 'Pop', css: '.pb-value { color: gold; }' });

const start = () =>
  createTestHarness(variables, {
    fakes: {
      core: {
        rpc: {
          overlays: () => instances,
          variables: () => [
            {
              id: 'v1',
              name: 'hydrate',
              type: 'number' as const,
              scope: 'global' as const,
              modsMayUse: true,
            },
            {
              id: 'v2',
              name: 'hugs',
              type: 'number' as const,
              scope: 'viewer' as const,
              modsMayUse: true,
            },
          ],
          manualFlows: () => [
            { id: 'f1', name: 'Socials', enabled: true, modsMayUse: false },
            { id: 'f2', name: 'Raffle', enabled: false, modsMayUse: true },
          ],
          permissions: () => ({ modsMayEdit: false }),
        },
      },
    },
  });

describe('variables plugin', () => {
  it('shows, hides and switches looks', async () => {
    const harness = await start();
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      look: null,
    });
    await expect(
      harness.call('variables.showOverlay', { instance: 'o1', look: 'Celebrate' }),
    ).resolves.toEqual({ ok: true, look: 'Celebrate' });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: true,
      look: 'Celebrate',
    });
    await expect(harness.call('variables.hideOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
      look: 'Celebrate',
    });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      look: 'Celebrate',
    });
    await expect(
      harness.call('variables.switchLook', { instance: 'o1', look: 'Normal' }),
    ).resolves.toEqual({ ok: true, look: 'Normal' });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      look: 'Normal',
    });
    await harness.idle();
    expect(
      harness.events
        .filter((event) => event.name === 'variables.overlayChanged')
        .map((event) => event.payload),
    ).toEqual([
      { instance: 'o1', shown: true, look: 'Celebrate' },
      { instance: 'o1', shown: false, look: 'Celebrate' },
      { instance: 'o1', shown: false, look: 'Normal' },
    ]);
    await harness.stop();
  });

  it('refuses an unknown overlay instance', async () => {
    const harness = await start();
    await expect(
      harness.call('variables.showOverlay', { instance: 'gone' }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'not-found',
      error: { code: 'overlay-not-found', instance: 'gone' },
    });
    await harness.idle();
    expect(harness.events.some((event) => event.name === 'variables.overlayChanged')).toBe(false);
    await harness.stop();
  });

  it('uses the default look for a look the style lacks', async () => {
    const harness = await start();
    await expect(
      harness.call('variables.switchLook', { instance: 'o2', look: 'Celebrate' }),
    ).resolves.toEqual({ ok: true, look: 'Plain' });
    await expect(harness.call('variables.overlayState', { instance: 'o2' })).resolves.toEqual({
      shown: false,
      look: null,
    });
    await expect(
      harness.call('variables.showOverlay', { instance: 'o2', look: 'Celebrate' }),
    ).resolves.toEqual({ ok: true, look: 'Plain' });
    await expect(harness.call('variables.showOverlay', { instance: 'o4' })).resolves.toEqual({
      ok: true,
      look: 'Normal',
    });
    await harness.stop();
  });

  it('falls back to the Counter preset for a missing saved style', async () => {
    instances = [using('o7', 'Lost', { variable: 'v1', style: 'style:gone' })];
    const harness = await start();
    await expect(
      harness.call('variables.showOverlay', { instance: 'o7', look: 'Celebrate' }),
    ).resolves.toEqual({ ok: true, look: 'Normal' });
    await expect(harness.call('variables.style', { ref: 'style:gone' })).resolves.toEqual(
      PRESETS[0]?.style,
    );
    await harness.stop();
  });

  it('creates, lists, updates, renames and deletes styles', async () => {
    const harness = await start();
    const id = created(
      await harness.call('variables.createStyle', {
        name: 'Hydrate',
        looks: [{ name: 'Normal' }, Pop],
        defaultLook: 'Normal',
      }),
    );
    instances = [
      ...INSTANCES,
      using('o5', 'Hydrate box', { variable: 'v1', style: `style:${id}` }),
    ];
    await expect(harness.call('variables.styles')).resolves.toEqual([
      {
        id,
        name: 'Hydrate',
        looks: [Normal, Pop],
        defaultLook: 'Normal',
        usedBy: [{ id: 'o5', name: 'Hydrate box' }],
      },
    ]);
    await expect(harness.call('variables.style', { ref: `style:${id}` })).resolves.toEqual({
      looks: [Normal, Pop],
      defaultLook: 'Normal',
    });
    await expect(harness.call('variables.style', { ref: 'preset:counter' })).resolves.toEqual(
      PRESETS[0]?.style,
    );
    await expect(harness.call('variables.style', { ref: 'custom' })).resolves.toBeNull();
    await expect(
      harness.call('variables.showOverlay', { instance: 'o5', look: 'Pop' }),
    ).resolves.toEqual({ ok: true, look: 'Pop' });

    await expect(
      harness.call('variables.updateStyle', { id, looks: [Normal], defaultLook: 'Normal' }),
    ).resolves.toEqual({ ok: true });
    await expect(
      harness.call('variables.showOverlay', { instance: 'o5', look: 'Pop' }),
    ).resolves.toEqual({ ok: true, look: 'Normal' });
    await expect(harness.call('variables.renameStyle', { id, name: 'Water' })).resolves.toEqual({
      ok: true,
    });
    const other = created(
      await harness.call('variables.createStyle', {
        name: 'Other',
        looks: [Normal],
        defaultLook: 'Normal',
      }),
    );
    await expect(harness.call('variables.deleteStyle', { id: other })).resolves.toEqual({
      ok: true,
    });
    await expect(harness.call('variables.styles')).resolves.toMatchObject([
      { id, name: 'Water', looks: [Normal] },
    ]);
    await harness.idle();
    expect(styleEvents(harness)).toBe(5);
    await harness.stop();
  });

  it('refuses a taken style name', async () => {
    const harness = await start();
    const style = { looks: [Normal], defaultLook: 'Normal' };
    await harness.call('variables.createStyle', { name: 'Hydrate', ...style });
    await expect(
      harness.call('variables.createStyle', { name: ' hydrate ', ...style }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'custom',
      error: { code: 'style-name-taken', name: 'hydrate' },
    });
    const other = created(
      await harness.call('variables.createStyle', { name: 'Deaths', ...style }),
    );
    await expect(
      harness.call('variables.renameStyle', { id: other, name: 'HYDRATE' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'style-name-taken' } });
    // Renaming a style to its own name in another case is fine.
    await expect(
      harness.call('variables.renameStyle', { id: other, name: 'DEATHS' }),
    ).resolves.toEqual({ ok: true });
    await harness.idle();
    expect(styleEvents(harness)).toBe(3);
    await harness.stop();
  });

  it('refuses more than 50 styles', async () => {
    const harness = await start();
    const style = { looks: [Normal], defaultLook: 'Normal' };
    for (let index = 0; index < 50; index += 1) {
      await harness.call('variables.createStyle', { name: `Style ${String(index)}`, ...style });
    }
    await expect(
      harness.call('variables.createStyle', { name: 'One more', ...style }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'custom',
      error: { code: 'too-many-styles' },
    });
    await expect(harness.call('variables.styles')).resolves.toHaveLength(50);
    await harness.stop();
  });

  it('refuses to delete a style in use, naming the overlays', async () => {
    const harness = await start();
    const id = created(
      await harness.call('variables.createStyle', {
        name: 'Hydrate',
        looks: [Normal],
        defaultLook: 'Normal',
      }),
    );
    instances = [
      using('o5', 'Hydrate box', { variable: 'v1', style: `style:${id}` }),
      // Doesn't parse (no variable), still counts as using it.
      using('o6', 'Broken', { style: `style:${id}` }),
    ];
    await expect(harness.call('variables.deleteStyle', { id })).resolves.toMatchObject({
      ok: false,
      reason: 'custom',
      error: { code: 'style-in-use', style: id, overlays: ['Hydrate box', 'Broken'] },
    });
    await expect(harness.call('variables.styles')).resolves.toHaveLength(1);
    await harness.stop();
  });

  it('answers style-not-found for unknown ids', async () => {
    const harness = await start();
    const notFound = { ok: false, reason: 'not-found', error: { code: 'style-not-found' } };
    await expect(
      harness.call('variables.updateStyle', { id: 'gone', looks: [Normal], defaultLook: 'Normal' }),
    ).resolves.toMatchObject(notFound);
    await expect(
      harness.call('variables.renameStyle', { id: 'gone', name: 'X' }),
    ).resolves.toMatchObject(notFound);
    await expect(harness.call('variables.deleteStyle', { id: 'gone' })).resolves.toMatchObject(
      notFound,
    );
    await harness.idle();
    expect(styleEvents(harness)).toBe(0);
    await harness.stop();
  });

  it('offers choices', async () => {
    const harness = await start();
    await expect(harness.call('variables.variableOptions')).resolves.toEqual([
      { value: 'v1', label: 'hydrate' },
    ]);
    await expect(harness.call('variables.overlayOptions')).resolves.toEqual([
      { value: 'o1', label: 'Hydrate' },
      { value: 'o2', label: 'Deaths' },
      { value: 'o3', label: 'Always' },
      { value: 'o4', label: 'Preset' },
    ]);
    await expect(harness.call('variables.flowOptions')).resolves.toEqual([
      { value: 'f1', label: 'Socials' },
      { value: 'f2', label: 'Raffle' },
    ]);
    await harness.stop();
  });

  it('answers the configured visibility before anything changed it', async () => {
    const harness = await start();
    await expect(harness.call('variables.overlayState', { instance: 'o3' })).resolves.toEqual({
      shown: true,
      look: null,
    });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      look: null,
    });
    await expect(harness.call('variables.overlayState', { instance: 'gone' })).resolves.toEqual({
      shown: null,
      look: null,
    });
    await harness.stop();
  });

  it('forgets a kept look the owner removed', async () => {
    const harness = await start();
    await harness.call('variables.showOverlay', { instance: 'o1', look: 'Celebrate' });
    instances = [display('o1', 'Hydrate', ['Normal'])];
    await expect(harness.call('variables.hideOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
      look: 'Normal',
    });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      look: null,
    });
    await expect(harness.call('variables.showOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
      look: 'Normal',
    });
    await harness.stop();
  });
});
