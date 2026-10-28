/**
 * Server tests: components, overlay visibility and held modes, the flow steps and the pickers,
 * against a fake core.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from '@petalbot/testing';
import { builtinOf } from '../src/builtins.ts';
import variables from '../src/server.ts';
import { subGoal } from './component/fixtures.ts';

const display = (id: string, name: string, config: Record<string, unknown>) => ({
  id,
  name,
  overlay: 'display',
  config,
});

let instances: ReturnType<typeof display>[] = [];
let values: Record<string, { name: string; value: number | string }> = {};

beforeEach(() => {
  instances = [display('o3', 'Always', { variable: 'v1', startsShown: true })];
  values = { v1: { name: 'subsToday', value: 7 }, v2: { name: 'subGoal', value: 10 } };
});

afterEach(() => {
  vi.useRealTimers();
});

const start = () =>
  createTestHarness(variables, {
    fakes: {
      core: {
        rpc: {
          overlays: () => instances,
          variableValues: ({ ids }: { ids: string[] }) =>
            Object.fromEntries(ids.flatMap((id) => (values[id] ? [[id, values[id]]] : []))),
          variables: () => [
            {
              id: 'v1',
              name: 'subsToday',
              type: 'number' as const,
              scope: 'global' as const,
              modsMayUse: true,
            },
            {
              id: 'v3',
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
        },
      },
    },
  });

type Harness = Awaited<ReturnType<typeof start>>;

const SUB_GOAL = { ...subGoal, name: 'Sub goal' };
const BINDINGS = { g: { kind: 'variable', variable: 'v2' } };

/** Creates the sub goal component and an overlay "Goal" (o1) that uses it. */
async function withGoal(harness: Harness): Promise<string> {
  const result = (await harness.call('variables.createComponent', SUB_GOAL)) as { ref: string };
  instances = [
    ...instances,
    display('o1', 'Goal', { variable: 'v1', component: result.ref, bindings: BINDINGS }),
  ];
  return result.ref;
}

const changes = (harness: Harness) =>
  harness.events
    .filter((event) => event.name === 'variables.overlayChanged')
    .map((event) => event.payload);
const componentEvents = (harness: Harness) =>
  harness.events.filter((event) => event.name === 'variables.componentsChanged').length;

describe('components', () => {
  it('creates, renames, updates and deletes components, built-ins read-only', async () => {
    const harness = await start();
    const ref = await withGoal(harness);
    expect(ref).toMatch(/^component:/);
    const list = (await harness.call('variables.components')) as {
      ref: string;
      name: string;
      builtin: boolean;
      usedBy: unknown[];
    }[];
    expect(list.map((item) => [item.ref, item.name, item.builtin])).toEqual([
      ['builtin:counter', 'Counter', true],
      [ref, 'Sub goal', false],
    ]);
    expect(list[1]?.usedBy).toEqual([{ id: 'o1', name: 'Goal' }]);
    await expect(
      harness.call('variables.renameComponent', { ref, name: 'counter' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'component-name-taken' } });
    await expect(
      harness.call('variables.renameComponent', { ref, name: 'Goal heart' }),
    ).resolves.toEqual({ ok: true });
    await expect(
      harness.call('variables.updateComponent', { ref, ...subGoal, css: '.x {}' }),
    ).resolves.toEqual({ ok: true });
    await expect(harness.call('variables.component', { ref })).resolves.toMatchObject({
      name: 'Goal heart',
      css: '.x {}',
    });
    await expect(
      harness.call('variables.updateComponent', { ref: 'builtin:counter', ...subGoal }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'builtin-read-only' } });
    await expect(
      harness.call('variables.deleteComponent', { ref: 'builtin:counter' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'builtin-read-only' } });
    instances = instances.filter((instance) => instance.id !== 'o1');
    await expect(harness.call('variables.deleteComponent', { ref })).resolves.toEqual({
      ok: true,
    });
    await expect(harness.call('variables.deleteComponent', { ref })).resolves.toMatchObject({
      ok: false,
      error: { code: 'component-not-found' },
    });
    await harness.idle();
    expect(componentEvents(harness)).toBe(4);
    await harness.stop();
  });

  it('refuses deleting a component in use, naming the overlays', async () => {
    const harness = await start();
    const ref = await withGoal(harness);
    await expect(harness.call('variables.deleteComponent', { ref })).resolves.toMatchObject({
      ok: false,
      error: { code: 'component-in-use', overlays: ['Goal'] },
    });
    await harness.stop();
  });

  it('refuses a taken name and a 51st component', async () => {
    const harness = await start();
    await expect(
      harness.call('variables.createComponent', { ...SUB_GOAL, name: 'Counter' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'component-name-taken' } });
    for (let i = 0; i < 50; i += 1) {
      await harness.call('variables.createComponent', { ...SUB_GOAL, name: `C${String(i)}` });
    }
    await expect(
      harness.call('variables.createComponent', { ...SUB_GOAL, name: 'One more' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'too-many-components' } });
    await expect(
      harness.call('variables.importComponent', { ...SUB_GOAL, name: 'One more' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'too-many-components' } });
    await harness.stop();
  });

  it('imports under a free name', async () => {
    const harness = await start();
    await harness.call('variables.createComponent', SUB_GOAL);
    await expect(harness.call('variables.importComponent', SUB_GOAL)).resolves.toMatchObject({
      ok: true,
      name: 'Sub goal (2)',
    });
    await expect(harness.call('variables.importComponent', SUB_GOAL)).resolves.toMatchObject({
      ok: true,
      name: 'Sub goal (3)',
    });
    await expect(
      harness.call('variables.importComponent', { ...SUB_GOAL, name: 'Counter' }),
    ).resolves.toMatchObject({ ok: true, name: 'Counter (2)' });
    await harness.stop();
  });

  it('answers the Counter for an unknown component ref', async () => {
    const harness = await start();
    await expect(harness.call('variables.component', { ref: 'component:gone' })).resolves.toEqual(
      builtinOf('builtin:counter'),
    );
    await harness.stop();
  });
});

describe('overlay modes', () => {
  it('switches to a held mode and back to automatic', async () => {
    const harness = await start();
    await withGoal(harness);
    await expect(
      harness.call('variables.switchMode', { instance: 'o1', mode: 'hype' }),
    ).resolves.toEqual({ ok: true, mode: 'hype' });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      mode: 'hype',
    });
    await expect(
      harness.call('variables.switchMode', { instance: 'o1', mode: 'Automatic' }),
    ).resolves.toEqual({ ok: true, mode: 'normal' });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      mode: null,
    });
    await harness.idle();
    expect(changes(harness)).toEqual([
      { instance: 'o1', shown: false, mode: 'hype' },
      { instance: 'o1', shown: false, mode: null },
    ]);
    await harness.stop();
  });

  it('a hold outlives value changes and ends on automatic', async () => {
    const harness = await start();
    await withGoal(harness);
    values.v1 = { name: 'subsToday', value: 10 };
    await harness.call('variables.switchMode', { instance: 'o1', mode: 'hype' });
    values.v1 = { name: 'subsToday', value: 11 };
    await expect(harness.call('variables.showOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
      mode: 'hype',
    });
    await expect(
      harness.call('variables.switchMode', { instance: 'o1', mode: 'automatic' }),
    ).resolves.toEqual({ ok: true, mode: 'reached' });
    await harness.stop();
  });

  it('ends a hold after its seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const harness = await start();
    await withGoal(harness);
    await harness.call('variables.switchMode', { instance: 'o1', mode: 'hype', seconds: 5 });
    await vi.advanceTimersByTimeAsync(3000);
    await harness.call('variables.switchMode', { instance: 'o1', mode: 'hype', seconds: 5 });
    await vi.advanceTimersByTimeAsync(3000);
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      mode: 'hype',
    });
    await vi.advanceTimersByTimeAsync(2500);
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      mode: null,
    });
    await harness.idle();
    expect(changes(harness).at(-1)).toEqual({ instance: 'o1', shown: false, mode: null });
    await harness.stop();
  });

  it('show and hide keep a timed hold running', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const harness = await start();
    await withGoal(harness);
    await harness.call('variables.switchMode', { instance: 'o1', mode: 'hype', seconds: 5 });
    await harness.call('variables.showOverlay', { instance: 'o1' });
    await harness.call('variables.hideOverlay', { instance: 'o1' });
    await vi.advanceTimersByTimeAsync(5500);
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      mode: null,
    });
    await harness.stop();
  });

  it("matches mode names without case and holds the component's spelling", async () => {
    const harness = await start();
    await withGoal(harness);
    await expect(
      harness.call('variables.switchMode', { instance: 'o1', mode: 'HYPE' }),
    ).resolves.toEqual({ ok: true, mode: 'hype' });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: false,
      mode: 'hype',
    });
    await harness.stop();
  });

  it('a held mode the component lost counts as automatic', async () => {
    const harness = await start();
    const ref = await withGoal(harness);
    await harness.call('variables.switchMode', { instance: 'o1', mode: 'hype' });
    await harness.call('variables.updateComponent', {
      ref,
      ...subGoal,
      modes: subGoal.modes.filter((mode) => mode.name !== 'hype'),
    });
    await expect(harness.call('variables.showOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
      mode: 'normal',
    });
    await expect(
      harness.call('variables.switchMode', { instance: 'o1', mode: 'gone' }),
    ).resolves.toEqual({ ok: true, mode: 'normal' });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: true,
      mode: null,
    });
    await harness.stop();
  });

  it('hide and show keep the held mode', async () => {
    const harness = await start();
    await withGoal(harness);
    await harness.call('variables.switchMode', { instance: 'o1', mode: 'hype' });
    await expect(harness.call('variables.hideOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
      mode: 'hype',
    });
    await expect(harness.call('variables.showOverlay', { instance: 'o1' })).resolves.toEqual({
      ok: true,
      mode: 'hype',
    });
    await expect(harness.call('variables.overlayState', { instance: 'o1' })).resolves.toEqual({
      shown: true,
      mode: 'hype',
    });
    await harness.stop();
  });

  it('fails steps for an unknown overlay', async () => {
    const harness = await start();
    for (const call of [
      harness.call('variables.showOverlay', { instance: 'gone' }),
      harness.call('variables.hideOverlay', { instance: 'gone' }),
      harness.call('variables.switchMode', { instance: 'gone', mode: 'x' }),
    ]) {
      await expect(call).resolves.toMatchObject({
        ok: false,
        reason: 'not-found',
        error: { code: 'overlay-not-found', instance: 'gone' },
      });
    }
    await harness.idle();
    expect(changes(harness)).toEqual([]);
    await harness.stop();
  });

  it('answers the configured visibility before anything changed it', async () => {
    const harness = await start();
    await expect(harness.call('variables.overlayState', { instance: 'o3' })).resolves.toEqual({
      shown: true,
      mode: null,
    });
    await expect(harness.call('variables.overlayState', { instance: 'gone' })).resolves.toEqual({
      shown: null,
      mode: null,
    });
    await expect(harness.call('variables.showOverlay', { instance: 'o3' })).resolves.toEqual({
      ok: true,
      mode: 'normal',
    });
    await harness.stop();
  });
});

describe('pickers', () => {
  it('offers choices', async () => {
    const harness = await start();
    await withGoal(harness);
    await expect(harness.call('variables.variableOptions')).resolves.toEqual([
      { value: 'v1', label: 'subsToday' },
    ]);
    await expect(harness.call('variables.overlayOptions')).resolves.toEqual([
      { value: 'o3', label: 'Always' },
      { value: 'o1', label: 'Goal' },
    ]);
    await expect(harness.call('variables.flowOptions')).resolves.toEqual([
      { value: 'f1', label: 'Socials' },
      { value: 'f2', label: 'Raffle' },
    ]);
    await harness.stop();
  });

  it('offers a mod every flow only with Edit flows', async () => {
    const harness = await start();
    const asMod = () =>
      harness.kernel.callFromClient('variables.flowOptions', undefined, {
        kind: 'panel',
        user: { id: 'u-mod', name: 'mia', role: 'mod' },
      });
    await expect(asMod()).resolves.toHaveLength(2);
    harness.setPermission('core.editFlows', false);
    await expect(asMod()).resolves.toEqual([{ value: 'f2', label: 'Raffle' }]);
    await harness.stop();
  });
});
