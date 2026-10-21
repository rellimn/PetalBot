/**
 * Server tests: overlay visibility, the flow steps and the pickers, against a fake core.
 */
import { describe, expect, it } from 'vitest';
import { createTestHarness } from '@petalbot/testing';
import variables from '../src/server.ts';

const display = (id: string, name: string, looks: string[] = ['Normal', 'Celebrate']) => ({
  id,
  name,
  overlay: 'display',
  config: { looks: looks.map((look) => ({ name: look })) },
});

let instances = [
  display('o1', 'Hydrate'),
  display('o2', 'Deaths', ['Plain']),
  { ...display('o3', 'Always'), config: { startsShown: true, looks: [{ name: 'Normal' }] } },
];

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
    ).resolves.toEqual({ ok: true });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: true,
      look: 'Celebrate',
    });
    await harness.call('variables.hideOverlay', { instance: 'o1' });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      look: 'Celebrate',
    });
    await harness.call('variables.switchLook', { instance: 'o1', look: 'Normal' });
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

  it('refuses a look the instance does not have', async () => {
    const harness = await start();
    await expect(
      harness.call('variables.switchLook', { instance: 'o2', look: 'Celebrate' }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'look-not-found', instance: 'o2', look: 'Celebrate' },
    });
    await expect(
      harness.call('variables.showOverlay', { instance: 'o2', look: 'Celebrate' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'look-not-found' } });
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
    const before = instances;
    await harness.call('variables.showOverlay', { instance: 'o1', look: 'Celebrate' });
    instances = [display('o1', 'Hydrate', ['Normal'])];
    await expect(harness.call('variables.hideOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
    });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      look: null,
    });
    await expect(harness.call('variables.showOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
    });
    instances = before;
    await harness.stop();
  });
});
