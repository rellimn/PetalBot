import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { defineContract, definePlugin, type AnyPluginDefinition } from '@petalbot/sdk';
import { Kernel } from '../src/kernel.ts';
import { currentPlugin, runInPlugin } from '../src/index.ts';
import { DependencyActionRequired, PluginManager } from '../src/index.ts';
import { openDatabase, type Sqlite } from '../src/index.ts';
import { PluginStateStore } from '../src/storage/plugin-state-store.ts';
import { createStorage } from '../src/index.ts';
import { randomBytes } from 'node:crypto';
import { counterContract, createMemoryLogger, listenerContract, writeBuild } from './helpers.ts';

const brokenContract = defineContract({ id: 'broken', version: '1.0.0' });

async function writeManifest(
  root: string,
  id: string,
  dependencies: Record<string, string> = {},
): Promise<void> {
  const dir = join(root, id);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      petalbot: { id, apiVersion: 3, dependencies },
    }),
  );
  await writeBuild(dir);
}

async function setup(
  options: {
    listenerRange?: string;
    sqlite?: Sqlite;
    maxBundleBytes?: number;
    startNewPlugins?: boolean;
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'petalbot-manager-'));
  await writeManifest(root, 'counter');
  await writeManifest(root, 'listener', { counter: options.listenerRange ?? '^1.0.0' });
  await writeManifest(root, 'broken');
  const calls: string[] = [];
  const loadScopes: (string | undefined)[] = [];
  const definitions: Record<string, AnyPluginDefinition> = {
    counter: definePlugin(
      defineContract({
        ...counterContract,
        settings: z.object({ step: z.number().int().min(1).default(1) }),
      }),
      {
        kv: { boots: z.number() },
        async setup(ctx) {
          calls.push('counter');
          await ctx.kv.set('boots', 1);
          return { rpc: { double: ({ n }) => n * 2 } };
        },
      },
    ),
    listener: definePlugin(listenerContract, {
      dependencies: [counterContract],
      setup() {
        calls.push('listener');
      },
    }),
    broken: definePlugin(brokenContract, {
      setup() {
        throw new Error('boom');
      },
    }),
  };
  const sqlite = options.sqlite ?? openDatabase(':memory:');
  const storage = createStorage(sqlite, randomBytes(32));
  const kernel = new Kernel({ logger: createMemoryLogger(), storage });
  const manager = new PluginManager({
    kernel,
    sqlite,
    roots: [root],
    logger: createMemoryLogger(),
    ...(options.maxBundleBytes === undefined ? {} : { maxBundleBytes: options.maxBundleBytes }),
    ...(options.startNewPlugins === undefined ? {} : { startNewPlugins: options.startNewPlugins }),
    load: (plugin) => {
      loadScopes.push(currentPlugin());
      const definition = definitions[plugin.id];
      if (!definition) return Promise.reject(new Error(`no definition for ${plugin.id}`));
      return Promise.resolve(definition);
    },
  });
  return { manager, kernel, storage, sqlite, calls, definitions, root, loadScopes };
}

describe('PluginManager', () => {
  it('starts enabled plugins in dependency order and leaves the rest disabled', async () => {
    const { manager, sqlite, calls } = await setup();
    const store = new PluginStateStore(sqlite);
    store.setEnabled('listener', true);
    store.setEnabled('counter', true);
    await manager.start();
    expect(calls).toEqual(['counter', 'listener']);
    expect(manager.list().map((p) => [p.id, p.state, p.enabled])).toEqual([
      ['broken', 'disabled', false],
      ['counter', 'running', true],
      ['listener', 'running', true],
    ]);
  });

  it('requires confirmation to enable missing dependencies', async () => {
    const { manager } = await setup();
    await manager.start();
    const error: unknown = await manager.enable('listener').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DependencyActionRequired);
    expect((error as DependencyActionRequired).plugins).toEqual(['counter']);
    await manager.enable('listener', { withDependencies: true });
    expect(manager.get('counter')).toMatchObject({ state: 'running', enabled: true });
    expect(manager.get('listener')).toMatchObject({ state: 'running', enabled: true });
  });

  it('requires confirmation to disable running dependents', async () => {
    const { manager } = await setup();
    await manager.start();
    await manager.enable('listener', { withDependencies: true });
    await expect(manager.disable('counter')).rejects.toBeInstanceOf(DependencyActionRequired);
    await manager.disable('counter', { withDependents: true });
    expect(manager.get('counter')).toMatchObject({ state: 'disabled', enabled: false });
    expect(manager.get('listener')).toMatchObject({ state: 'disabled', enabled: false });
  });

  it('marks plugins failed when setup throws and reports why', async () => {
    const { manager } = await setup();
    await manager.start();
    await expect(manager.enable('broken')).rejects.toThrow('boom');
    expect(manager.get('broken')).toMatchObject({ state: 'failed', enabled: true, error: 'boom' });
    await manager.disable('broken');
    expect(manager.get('broken')).toMatchObject({ state: 'disabled', enabled: false });
  });

  it('reports graph problems as failed plugins', async () => {
    const { manager } = await setup({ listenerRange: '^2.0.0' });
    await manager.start();
    expect(manager.get('listener')).toMatchObject({
      state: 'failed',
      error: 'requires "counter@^2.0.0", found 1.0.0',
    });
    await expect(manager.enable('listener', { withDependencies: true })).rejects.toThrow(
      /cannot be loaded: requires "counter@\^2\.0\.0"/,
    );
  });

  it('reloads a plugin and restarts its dependents', async () => {
    const { manager, calls } = await setup();
    await manager.start();
    await manager.enable('listener', { withDependencies: true });
    await manager.reload('counter');
    expect(calls).toEqual(['counter', 'listener', 'counter', 'listener']);
    expect(manager.get('listener').state).toBe('running');
  });

  it('serializes concurrent lifecycle actions', async () => {
    const { manager } = await setup();
    await manager.start();
    const enabling = manager.enable('counter');
    const disabling = manager.disable('counter');
    await Promise.all([enabling, disabling]);
    expect(manager.get('counter')).toMatchObject({ state: 'disabled', enabled: false });
  });

  it('remembers enabled plugins across restarts', async () => {
    const sqlite = openDatabase(':memory:');
    const first = await setup({ sqlite });
    await first.manager.start();
    await first.manager.enable('counter');
    const second = await setup({ sqlite });
    await second.manager.start();
    expect(second.manager.get('counter').state).toBe('running');
  });

  it('deletes data only of stopped plugins', async () => {
    const { manager, storage } = await setup();
    await manager.start();
    await manager.enable('counter');
    expect(storage.kv.get('counter', 'boots')).toBe(1);
    await expect(manager.deleteData('counter')).rejects.toThrow(/Disable plugin "counter"/);
    await manager.disable('counter');
    await manager.deleteData('counter');
    expect(storage.kv.get('counter', 'boots')).toBeUndefined();
  });

  it('notifies listeners about state changes', async () => {
    const { manager } = await setup();
    await manager.start();
    const states: string[] = [];
    manager.onChange((info) => {
      if (info.id === 'counter') states.push(info.state);
    });
    await manager.enable('counter');
    await manager.disable('counter');
    expect(states).toEqual(['starting', 'running', 'stopping', 'disabled']);
  });

  it('reports a failed reload like a failed enable', async () => {
    const { manager, definitions } = await setup();
    await manager.start();
    await manager.enable('counter');
    definitions.counter = definePlugin(counterContract, {
      setup() {
        throw new Error('reload boom');
      },
    });
    await expect(manager.reload('counter')).rejects.toThrow('reload boom');
    expect(manager.get('counter')).toMatchObject({ state: 'failed', error: 'reload boom' });
  });

  it('keeps runtime failures across rescans', async () => {
    const { manager } = await setup();
    await manager.start();
    await expect(manager.enable('broken')).rejects.toThrow('boom');
    await manager.rescan();
    expect(manager.get('broken')).toMatchObject({ state: 'failed', enabled: true, error: 'boom' });
  });

  it('notifies listeners about problems found by a rescan', async () => {
    const { manager, root } = await setup();
    await manager.start();
    const seen: [string, string][] = [];
    manager.onChange((info) => {
      seen.push([info.id, info.state]);
    });
    await writeManifest(root, 'listener', { counter: '^2.0.0' });
    await manager.rescan();
    expect(seen).toEqual([['listener', 'failed']]);
  });

  it('refuses to delete data of enabled plugins', async () => {
    const { manager } = await setup();
    await manager.start();
    await expect(manager.enable('broken')).rejects.toThrow('boom');
    await expect(manager.deleteData('broken')).rejects.toThrow(
      'Disable plugin "broken" before deleting its data',
    );
  });

  it('runs plugin module code attributed to the plugin', async () => {
    const { manager, loadScopes } = await setup();
    await manager.start();
    await manager.enable('counter');
    expect(loadScopes).toEqual(['counter']);
  });

  it('announces plugins whose folder disappeared', async () => {
    const { manager, root } = await setup();
    await manager.start();
    const removed: string[] = [];
    manager.onRemoved((id) => {
      removed.push(id);
    });
    await rm(join(root, 'broken'), { recursive: true });
    await manager.rescan();
    expect(removed).toEqual(['broken']);
    expect(manager.list().map((p) => p.id)).toEqual(['counter', 'listener']);
  });

  it('stops all running plugins, dependents first, and keeps them enabled', async () => {
    const { manager, kernel, sqlite } = await setup();
    await manager.start();
    await manager.enable('listener', { withDependencies: true });
    const stopping: string[] = [];
    manager.onChange((info) => {
      if (info.state === 'stopping') stopping.push(info.id);
    });
    await manager.stopAll();
    expect(stopping).toEqual(['listener', 'counter']);
    expect(kernel.isRunning('counter')).toBe(false);
    const store = new PluginStateStore(sqlite);
    expect(store.isEnabled('counter') && store.isEnabled('listener')).toBe(true);
  });

  it('stops reporting health changes after dispose', async () => {
    const { manager, kernel } = await setup();
    await manager.start();
    await manager.enable('counter');
    const changes: string[] = [];
    manager.onChange((info) => {
      changes.push(info.id);
    });
    manager.dispose();
    runInPlugin('counter', () => kernel.reportUncaught(new Error('late')));
    expect(changes).toEqual([]);
  });

  it('returns stored settings and their schema, also for stopped plugins', async () => {
    const { manager } = await setup();
    await manager.start();
    const initial = await manager.settings('counter');
    expect(initial.values).toEqual({ step: 1 });
    expect(initial.schema).toBeDefined();
    await manager.updateSettings('counter', { step: 3 });
    await expect(manager.settings('counter')).resolves.toMatchObject({ values: { step: 3 } });
  });
});
describe('PluginManager contracts', () => {
  it('includes disabled plugins and names the ones that fail to load', async () => {
    const { manager, definitions } = await setup();
    await manager.start();
    delete definitions.broken;
    const { sources, unloadable } = await manager.contracts();
    expect(sources.map((source) => [source.contract.id, source.running])).toEqual([
      ['counter', false],
      ['listener', false],
    ]);
    expect(unloadable).toEqual(['broken']);
    await manager.enable('counter');
    const after = await manager.contracts();
    expect(after.sources.find((source) => source.contract.id === 'counter')?.running).toBe(true);
  });
});

describe('PluginManager UI facts', () => {
  it("loads a stopped plugin's definition once and then reports hasSettings", async () => {
    const { manager, loadScopes } = await setup();
    await manager.start();
    expect(manager.get('counter')).not.toHaveProperty('hasSettings');
    await manager.settings('counter');
    await manager.settings('counter');
    await manager.updateSettings('counter', { step: 2 });
    expect(loadScopes).toEqual(['counter']);
    expect(manager.get('counter')).toMatchObject({ hasSettings: true, hasPanel: false });
    expect(manager.get('listener').hasSettings).toBeUndefined();
    // Starting always imports fresh code.
    await manager.enable('counter');
    expect(loadScopes).toEqual(['counter', 'counter']);
    await manager.rescan();
    await manager.disable('counter', { withDependents: true });
    await manager.settings('counter');
    expect(loadScopes).toEqual(['counter', 'counter']);
  });

  it('forgets cached definitions of stopped plugins on rescan', async () => {
    const { manager, loadScopes } = await setup();
    await manager.start();
    await manager.settings('counter');
    await manager.rescan();
    await manager.settings('counter');
    expect(loadScopes).toEqual(['counter', 'counter']);
  });

  it('reports the panel bundle of running plugins only', async () => {
    const { manager, root } = await setup();
    await writeBuild(join(root, 'counter'), { panel: 'dist/panel/panel.js' });
    await mkdir(join(root, 'counter', 'dist', 'panel'), { recursive: true });
    await writeFile(join(root, 'counter', 'dist', 'panel', 'panel.js'), 'export default 1;');
    await writeFile(join(root, 'counter', 'dist', 'panel', 'panel.css'), '.a{}');
    await manager.start();
    expect(manager.get('counter')).toMatchObject({ hasPanel: true });
    expect(manager.get('counter').panel).toBeUndefined();
    await manager.enable('counter');
    const bundle = manager.panelSnapshot('counter');
    expect(bundle?.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(manager.get('counter').panel).toEqual({
      entry: `/plugins/counter/${bundle?.hash ?? ''}/panel.js`,
      styles: [`/plugins/counter/${bundle?.hash ?? ''}/panel.css`],
    });
    await manager.disable('counter', { withDependents: true });
    expect(manager.panelSnapshot('counter')).toBeUndefined();
    expect(manager.get('counter').panel).toBeUndefined();
  });

  it('refuses to start a plugin whose bundles are too large, without running setup', async () => {
    const { manager, root, calls } = await setup({ maxBundleBytes: 100 });
    await writeBuild(join(root, 'counter'), { panel: 'dist/panel/panel.js' });
    await mkdir(join(root, 'counter', 'dist', 'panel'), { recursive: true });
    await writeFile(join(root, 'counter', 'dist', 'panel', 'panel.js'), 'x'.repeat(200));
    await manager.start();
    await expect(manager.enable('counter')).rejects.toThrow('larger than 100 bytes');
    expect(manager.get('counter')).toMatchObject({ state: 'failed' });
    expect(calls).not.toContain('counter');
  });

  it('starts a plugin whose panel is not built, without a bundle', async () => {
    const { manager, root } = await setup();
    await writeBuild(join(root, 'counter'), { panel: 'dist/panel/panel.js' });
    await manager.start();
    await manager.enable('counter');
    expect(manager.get('counter')).toMatchObject({ state: 'running', hasPanel: true });
    expect(manager.get('counter').panel).toBeUndefined();
  });

  it('refuses to start a plugin whose contract declares an overlay that was not built', async () => {
    const { manager, definitions, calls } = await setup();
    definitions.counter = definePlugin(
      defineContract({
        ...counterContract,
        overlays: { box: { config: z.object({}), events: [], rpc: [] } },
      }),
      {
        setup() {
          calls.push('counter');
          return { rpc: { double: ({ n }) => n * 2 } };
        },
      },
    );
    await manager.start();
    await expect(manager.enable('counter')).rejects.toThrow(
      'Overlay "box" is declared in the contract but was not built (src/overlays/box.tsx)',
    );
    expect(calls).not.toContain('counter');
  });

  it('starts plugins seen for the first time when startNewPlugins is set', async () => {
    const { manager, sqlite } = await setup({ startNewPlugins: true });
    await manager.start();
    expect(manager.list().map((p) => [p.id, p.state, p.enabled])).toEqual([
      ['broken', 'failed', true],
      ['counter', 'running', true],
      ['listener', 'running', true],
    ]);
    expect(new PluginStateStore(sqlite).has('counter')).toBe(true);
  });

  it('never re-enables a plugin the user disabled', async () => {
    const sqlite = openDatabase(':memory:');
    new PluginStateStore(sqlite).setEnabled('counter', false);
    const { manager } = await setup({ sqlite, startNewPlugins: true });
    await manager.start();
    expect(manager.get('counter')).toMatchObject({ state: 'disabled', enabled: false });
    await manager.rescan();
    expect(manager.get('counter')).toMatchObject({ state: 'disabled', enabled: false });
  });

  it('starts a plugin that appears on a rescan', async () => {
    const { manager, root, definitions } = await setup({ startNewPlugins: true });
    await manager.start();
    definitions.quotes = definePlugin(defineContract({ id: 'quotes', version: '1.0.0' }), {
      setup: () => undefined,
    });
    await writeManifest(root, 'quotes');
    await manager.rescan();
    expect(manager.get('quotes')).toMatchObject({ state: 'running', enabled: true });
  });

  it('leaves new plugins disabled without startNewPlugins', async () => {
    const { manager, sqlite } = await setup();
    await manager.start();
    expect(manager.get('counter')).toMatchObject({ state: 'disabled', enabled: false });
    expect(new PluginStateStore(sqlite).has('counter')).toBe(false);
  });

  it('starts a plugin stored as enabled when a rescan finds it again', async () => {
    const { manager, root, sqlite } = await setup({ startNewPlugins: true });
    await rm(join(root, 'counter'), { recursive: true });
    await rm(join(root, 'listener'), { recursive: true });
    new PluginStateStore(sqlite).setEnabled('counter', true);
    await manager.start();
    expect(manager.list().map((p) => p.id)).toEqual(['broken']);
    await writeManifest(root, 'counter');
    await manager.rescan();
    expect(manager.get('counter')).toMatchObject({ state: 'running', enabled: true });
  });

  it('reads the build marker again when it starts a plugin', async () => {
    const { manager, root } = await setup();
    await manager.start();
    await manager.enable('counter');
    expect(manager.get('counter').hasPanel).toBe(false);
    await mkdir(join(root, 'counter', 'dist', 'panel'), { recursive: true });
    await writeFile(join(root, 'counter', 'dist', 'panel', 'panel.js'), 'export default 1;');
    await writeBuild(join(root, 'counter'), { panel: 'dist/panel/panel.js' });
    await manager.reload('counter');
    expect(manager.get('counter').hasPanel).toBe(true);
    expect(manager.panelSnapshot('counter')).toBeDefined();
    await writeFile(join(root, 'counter', 'dist', 'build.json'), JSON.stringify({ builtAt: 1 }));
    await expect(manager.reload('counter')).rejects.toThrow(
      /^Not built: dist\/build.json is invalid/,
    );
    expect(manager.get('counter').state).toBe('failed');
  });
});

describe('PluginManager dev-only and default-enabled plugins', () => {
  const plain = (id: string) =>
    definePlugin(defineContract({ id, version: '1.0.0' }), { setup: () => undefined });

  async function rootWith(manifests: Record<string, Record<string, unknown>>): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'petalbot-manager-'));
    for (const [id, extra] of Object.entries(manifests)) {
      const dir = join(root, id);
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'package.json'),
        JSON.stringify({ name: id, version: '1.0.0', petalbot: { id, apiVersion: 3, ...extra } }),
      );
      await writeBuild(dir);
    }
    return root;
  }

  function managerFor(
    root: string,
    options: { devOnlyPlugins?: boolean; sqlite?: Sqlite; startNewPlugins?: boolean } = {},
  ) {
    const sqlite = options.sqlite ?? openDatabase(':memory:');
    const kernel = new Kernel({
      logger: createMemoryLogger(),
      storage: createStorage(sqlite, randomBytes(32)),
    });
    const manager = new PluginManager({
      kernel,
      sqlite,
      roots: [root],
      logger: createMemoryLogger(),
      ...(options.devOnlyPlugins === undefined ? {} : { devOnlyPlugins: options.devOnlyPlugins }),
      ...(options.startNewPlugins === undefined
        ? {}
        : { startNewPlugins: options.startNewPlugins }),
      load: (plugin) => Promise.resolve(plain(plugin.id)),
    });
    return { manager, kernel, sqlite };
  }

  it('skips dev-only plugins when they are off', async () => {
    const root = await rootWith({ a: { devOnly: true }, b: {} });
    const off = managerFor(root, { devOnlyPlugins: false });
    await off.manager.start();
    expect(off.manager.list().map((p) => p.id)).toEqual(['b']);
    await expect(off.manager.enable('a')).rejects.toThrow('Unknown plugin "a"');
    const on = managerFor(root);
    await on.manager.start();
    expect(on.manager.list().map((p) => p.id)).toEqual(['a', 'b']);
    expect(on.manager.get('a').devOnly).toBe(true);
    expect(on.manager.get('b').devOnly).toBe(false);
  });

  it("plugin info carries the manifest's accounts flag for a disabled plugin", async () => {
    const root = await rootWith({ a: { accounts: true }, b: {} });
    const { manager } = managerFor(root, { startNewPlugins: false });
    await manager.start();
    expect(manager.get('a').state).toBe('disabled');
    expect(manager.get('a').accounts).toBe(true);
    expect(manager.get('b').accounts).toBe(false);
  });

  it('enables a default-enabled plugin on first sight', async () => {
    const root = await rootWith({ a: { defaultEnabled: true }, b: {} });
    const sqlite = openDatabase(':memory:');
    const first = managerFor(root, { sqlite, startNewPlugins: false });
    await first.manager.start();
    expect(first.manager.get('a').state).toBe('running');
    expect(first.manager.get('b').state).toBe('disabled');
    await first.manager.disable('a');
    await first.manager.stopAll();
    const second = managerFor(root, { sqlite, startNewPlugins: false });
    await second.manager.start();
    expect(second.manager.get('a').state).toBe('disabled');
  });
});

describe('PluginManager built-in plugins', () => {
  const baseContract = defineContract({
    id: 'base',
    version: '1.0.0',
    rpc: { ping: { kind: 'query', output: z.string() } },
  });
  const userContract = defineContract({ id: 'user', version: '1.0.0' });

  async function withBuiltin(range = '^1.0.0') {
    const root = await mkdtemp(join(tmpdir(), 'petalbot-manager-'));
    await writeManifest(root, 'user', { base: range });
    const stops: string[] = [];
    const answers: string[] = [];
    const sqlite = openDatabase(':memory:');
    const kernel = new Kernel({
      logger: createMemoryLogger(),
      storage: createStorage(sqlite, randomBytes(32)),
    });
    const manager = new PluginManager({
      kernel,
      sqlite,
      roots: [root],
      logger: createMemoryLogger(),
      startNewPlugins: true,
      load: () =>
        Promise.resolve(
          definePlugin(userContract, {
            dependencies: [baseContract],
            async setup(ctx) {
              answers.push(await ctx.call('base.ping'));
              ctx.onDispose(() => {
                stops.push('user');
              });
            },
          }),
        ),
    });
    manager.addBuiltin(
      definePlugin(baseContract, {
        setup(ctx) {
          ctx.onDispose(() => {
            stops.push('base');
          });
          return { rpc: { ping: () => 'pong' } };
        },
      }),
      { name: 'Base things' },
    );
    return { manager, kernel, stops, answers };
  }

  it('starts built-in plugins first and lets plugins depend on them', async () => {
    const { manager, kernel, answers } = await withBuiltin();
    await manager.start();
    expect(manager.get('user').state).toBe('running');
    expect(answers).toEqual(['pong']);
    expect(manager.list().map((p) => p.id)).toEqual(['user']);
    expect(kernel.isRunning('base')).toBe(true);
    expect(() => manager.get('base')).toThrow('Unknown plugin "base"');
  });

  it('reports a version mismatch against a built-in', async () => {
    const { manager } = await withBuiltin('^2.0.0');
    await manager.start();
    expect(manager.get('user')).toMatchObject({
      state: 'failed',
      error: 'requires "base@^2.0.0", found 1.0.0',
    });
  });

  it('stops built-in plugins last', async () => {
    const { manager, stops } = await withBuiltin();
    await manager.start();
    await manager.stopAll();
    expect(stops).toEqual(['user', 'base']);
  });

  it('lists built-in contracts first in contracts(), for the flow catalog', async () => {
    const { manager } = await withBuiltin();
    await manager.start();
    const { sources } = await manager.contracts();
    expect(sources.map((source) => [source.contract.id, source.running])).toEqual([
      ['base', true],
      ['user', true],
    ]);
    expect(manager.builtinIds()).toEqual(['base']);
    expect(manager.list().map((info) => info.id)).toEqual(['user']);
  });

  it('names plugins by their manifest, else by the capitalized id', async () => {
    const { manager } = await withBuiltin();
    await manager.start();
    expect(manager.list().map((info) => [info.id, info.name])).toEqual([['user', 'User']]);
    const { sources } = await manager.contracts();
    expect(sources.map((source) => [source.contract.id, source.name])).toEqual([
      ['base', 'Base things'],
      ['user', 'User'],
    ]);
  });

  it('takes built-in plugins only before start', async () => {
    const { manager } = await withBuiltin();
    await manager.start();
    expect(() => {
      manager.addBuiltin(
        definePlugin(defineContract({ id: 'late', version: '1.0.0' }), { setup: () => undefined }),
      );
    }).toThrow('Add built-in plugins before start()');
  });
});
