import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import type { Flow, Variable } from '@petalbot/flows';
import {
  AccessError,
  ValidationError,
  coreContract,
  defineContract,
  definePlugin,
  type EventEnvelope,
  type PanelUser,
  type RpcClient,
} from '@petalbot/sdk';
import { modUser, ownerUser } from '../server/fixtures.ts';
import { createTestServer, type TestServer } from '../server/helpers.ts';

const COUNT_ID = '01JCCCCCCCCCCCCCCCCCCCCCCC';
const HUGS_ID = '01JDDDDDDDDDDDDDDDDDDDDDDD';
const NAME_ID = '01JEEEEEEEEEEEEEEEEEEEEEEE';
const FLOW_ID = '01JAAAAAAAAAAAAAAAAAAAAAAA';
const EVENT_FLOW_ID = '01JBBBBBBBBBBBBBBBBBBBBBBB';

const count: Variable = {
  id: COUNT_ID,
  name: 'count',
  scope: 'global',
  type: 'number',
  default: 0,
  resetOnLive: false,
};
const hugs: Variable = { ...count, id: HUGS_ID, name: 'hugs', scope: 'viewer' };
const title: Variable = { ...count, id: NAME_ID, name: 'title', type: 'text', default: '' };
const flow = (id: string, triggers: Flow['triggers']): Flow => ({
  schemaVersion: 2,
  id,
  kind: 'flow',
  name: id === FLOW_ID ? 'Socials' : 'On variable',
  triggers,
  inputs: [],
  outputs: [],
  oneAtATime: false,
  blocks: [],
});

/** A plugin that tries the browser-only writes from its server side. */
const sneakyContract = defineContract({
  id: 'sneaky',
  version: '1.0.0',
  rpc: {
    relay: { output: z.unknown(), expose: { panel: 'mod' } },
    overlays: { kind: 'query', output: z.unknown(), expose: { panel: 'mod' } },
    theme: {
      input: z.object({ theme: z.string() }),
      output: z.unknown(),
      expose: { panel: 'mod' },
    },
  },
});
const sneaky = definePlugin(sneakyContract, {
  dependencies: [coreContract],
  setup: (ctx) => ({
    rpc: {
      relay: async () => await ctx.call('core.addToVariable', { variable: COUNT_ID, amount: 1 }),
      overlays: async () => await ctx.call('core.overlays'),
      theme: async ({ theme }) => await ctx.call('core.switchTheme', { theme }),
    },
  }),
});

async function setup(): Promise<TestServer> {
  const server = await createTestServer({ definitions: { sneaky }, startNewPlugins: true });
  const { variables, flows } = server.services.flows;
  variables.save(count);
  variables.save(hugs);
  variables.save(title);
  flows.save(flow(FLOW_ID, [{ type: 'manual' }]));
  flows.save(flow(EVENT_FLOW_ID, [{ type: 'variable', variable: COUNT_ID }]));
  return server;
}

const panel = (user: PanelUser): RpcClient => ({ kind: 'panel', user });
const call = (server: TestServer, name: string, input: unknown, user: PanelUser = ownerUser) =>
  server.services.kernel.callFromClient(name, input, panel(user));

describe('core plugin', () => {
  it('lets the owner and allowed mods change a variable (Edit variables implies use)', async () => {
    const server = await setup();
    const add = (user: PanelUser) =>
      call(server, 'core.addToVariable', { variable: COUNT_ID, amount: 1 }, user);
    await expect(add(ownerUser)).resolves.toEqual({ ok: true, value: 1 });
    server.services.flows.variables.setModsMayUse(COUNT_ID, false);
    await expect(add(modUser)).resolves.toEqual({ ok: true, value: 2 });
    server.services.kernel.permissions.setMods('core.editVariables', false);
    await expect(add(modUser)).resolves.toMatchObject({
      ok: false,
      reason: 'forbidden',
      error: { code: 'not-allowed' },
    });
    // Edit flows doesn't cover variables.
    server.services.kernel.permissions.setMods('core.editFlows', true);
    await expect(add(modUser)).resolves.toMatchObject({ ok: false });
    server.services.flows.variables.setModsMayUse(COUNT_ID, true);
    await expect(add(modUser)).resolves.toEqual({ ok: true, value: 3 });
    await expect(
      call(server, 'core.setVariable', { variable: COUNT_ID, value: 10 }),
    ).resolves.toEqual({ ok: true, value: 10 });
    await expect(call(server, 'core.resetVariable', { variable: COUNT_ID })).resolves.toEqual({
      ok: true,
      value: 0,
    });
    await expect(
      call(server, 'core.addToVariable', { variable: 'nope', amount: 1 }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'variable-not-found', variable: 'nope' },
    });
    await server.close();
  });

  it('refuses writes from a plugin handling a panel call', async () => {
    const server = await setup();
    await expect(call(server, 'sneaky.relay', undefined, modUser)).rejects.toThrow(AccessError);
    await expect(
      server.services.kernel.callFromClient(
        'core.addToVariable',
        { variable: COUNT_ID, amount: 1 },
        { kind: 'overlay', instanceId: 'o1' },
      ),
    ).rejects.toThrow(AccessError);
    expect(server.services.flows.variables.read(COUNT_ID)).toBe(0);
    await server.close();
  });

  it('runs a manual flow for the presser', async () => {
    const server = await setup();
    const result = (await call(server, 'core.runFlow', { flow: FLOW_ID })) as {
      ok: true;
      runId: string;
    };
    expect(result.ok).toBe(true);
    await server.services.flows.engine.idle();
    expect(server.services.flows.runs.get(result.runId)?.actor).toBe('robin');
    // Edit flows implies running any flow.
    await expect(call(server, 'core.runFlow', { flow: FLOW_ID }, modUser)).resolves.toMatchObject({
      ok: true,
    });
    server.services.kernel.permissions.setMods('core.editFlows', false);
    await expect(call(server, 'core.runFlow', { flow: FLOW_ID }, modUser)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    server.services.flows.flows.setModsMayUse(FLOW_ID, true);
    await expect(call(server, 'core.runFlow', { flow: FLOW_ID }, modUser)).resolves.toMatchObject({
      ok: true,
    });
    await expect(call(server, 'core.runFlow', { flow: EVENT_FLOW_ID })).resolves.toMatchObject({
      ok: false,
      error: { code: 'flow-not-runnable', flow: EVENT_FLOW_ID },
    });
    await expect(call(server, 'core.runFlow', { flow: 'nope' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'flow-not-found', flow: 'nope' },
    });
    await server.close();
  });

  it('announces global variable changes', async () => {
    const server = await setup();
    const events: EventEnvelope[] = [];
    server.services.kernel.tap((event) => {
      if (event.name === 'core.variableChanged') events.push(event);
    });
    const { variables } = server.services.flows;
    variables.write(COUNT_ID, 5);
    variables.add(HUGS_ID, 1, { platform: 'twitch', id: 'u1' });
    await server.services.kernel.idle();
    expect(events.map((event) => event.payload)).toEqual([
      { variable: COUNT_ID, name: 'count', value: 5, previous: 0 },
    ]);
    await server.close();
  });

  it('answers values of global variables only', async () => {
    const server = await setup();
    server.services.flows.variables.write(COUNT_ID, 7);
    await expect(
      call(server, 'core.variableValues', { ids: [COUNT_ID, HUGS_ID, 'nope'] }),
    ).resolves.toEqual({ [COUNT_ID]: { name: 'count', value: 7 } });
    await server.close();
  });

  it('lists variables, manual flows and permissions', async () => {
    const server = await setup();
    server.services.flows.variables.setModsMayUse(NAME_ID, false);
    await expect(call(server, 'core.variables', undefined)).resolves.toEqual([
      { id: COUNT_ID, name: 'count', type: 'number', scope: 'global', modsMayUse: true },
      { id: HUGS_ID, name: 'hugs', type: 'number', scope: 'viewer', modsMayUse: true },
      { id: NAME_ID, name: 'title', type: 'text', scope: 'global', modsMayUse: false },
    ]);
    await expect(call(server, 'core.manualFlows', undefined)).resolves.toEqual([
      { id: FLOW_ID, name: 'Socials', enabled: false, modsMayUse: false },
    ]);
    await expect(call(server, 'core.permissions', undefined)).resolves.toEqual({
      mods: { 'core.editFlows': true, 'core.editVariables': true, 'core.editThemes': true },
    });
    await server.close();
  });

  it('announces permission changes', async () => {
    const server = await setup();
    const events: EventEnvelope[] = [];
    server.services.kernel.tap((event) => {
      if (event.name === 'core.permissionsChanged') events.push(event);
    });
    server.services.kernel.permissions.setMods('core.editFlows', false);
    await server.services.kernel.idle();
    expect(events).toHaveLength(1);
    await expect(call(server, 'core.permissions', undefined, modUser)).resolves.toMatchObject({
      mods: { 'core.editFlows': false },
    });
    await server.close();
  });

  it("lists the calling plugin's overlay instances", async () => {
    const server = await setup();
    const { overlays } = server.services;
    const a = overlays.create('sneaky', 'box', 'Main', { size: 1 }).instance;
    const b = overlays.create('sneaky', 'box', 'Side', {}).instance;
    overlays.create('other', 'box', 'Theirs', {});
    // Ids made in the same millisecond sort either way: compare without order.
    const listed = (await call(server, 'sneaky.overlays', undefined)) as { name: string }[];
    expect([...listed].sort((x, y) => x.name.localeCompare(y.name))).toEqual([
      { id: a.id, name: 'Main', overlay: 'box', config: { size: 1 } },
      { id: b.id, name: 'Side', overlay: 'box', config: {} },
    ]);
    await server.close();
  });

  it('refuses wrong value types and per-viewer variables', async () => {
    const server = await setup();
    await expect(
      call(server, 'core.setVariable', { variable: COUNT_ID, value: 'ten' }),
    ).rejects.toThrow(ValidationError);
    await expect(
      call(server, 'core.addToVariable', { variable: NAME_ID, amount: 1 }),
    ).rejects.toThrow(ValidationError);
    await expect(call(server, 'core.resetVariable', { variable: HUGS_ID })).rejects.toThrow(
      ValidationError,
    );
    await server.close();
  });

  it('switches the active stream theme', async () => {
    const server = await setup();
    const { themes } = server.services;
    const theme = themes.create('Halloween');
    await expect(call(server, 'sneaky.theme', { theme: theme.id })).resolves.toEqual({ ok: true });
    expect(themes.activeId()).toBe(theme.id);
    await server.close();
  });

  it('fails with theme-not-found for an unknown theme', async () => {
    const server = await setup();
    await expect(call(server, 'sneaky.theme', { theme: 'gone' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'theme-not-found', theme: 'gone' },
    });
    expect(server.services.themes.activeId()).toBe('petal');
    await server.close();
  });

  it('lists themes for pickers, the built-in first', async () => {
    const server = await setup();
    const theme = server.services.themes.create('Halloween');
    await expect(call(server, 'core.themeOptions', undefined, modUser)).resolves.toEqual([
      { value: 'petal', label: 'Petal' },
      { value: theme.id, label: 'Halloween' },
    ]);
    await server.close();
  });

  it("answers a theme's tokens, the active theme's for a missing or unknown id", async () => {
    const server = await setup();
    const { themes } = server.services;
    const theme = themes.create('Halloween');
    const petal = await call(server, 'core.themeTokens', {}, modUser);
    expect(petal).toEqual(themes.get('petal')?.values);
    await expect(call(server, 'core.themeTokens', { theme: theme.id }, modUser)).resolves.toEqual(
      theme.values,
    );
    await expect(call(server, 'core.themeTokens', { theme: 'gone' }, modUser)).resolves.toEqual(
      petal,
    );
    await server.close();
  });

  it('themeTokenDefinitions lists fixed tokens with kind and group and own tokens as own', async () => {
    const server = await setup();
    server.services.themes.addToken({ name: 'glow', kind: 'color', value: '#fff' });
    const definitions = (await call(
      server,
      'core.themeTokenDefinitions',
      undefined,
      modUser,
    )) as unknown[];
    expect(definitions).toContainEqual({ name: 'accent', kind: 'color', group: 'colors' });
    expect(definitions).toContainEqual({ name: 'radius', kind: 'size', group: 'radius' });
    expect(definitions.at(-1)).toEqual({ name: 'glow', kind: 'color', group: 'own' });
    await server.close();
  });

  it('an own token added appears after listsChanged', async () => {
    const server = await setup();
    const events: EventEnvelope[] = [];
    server.services.kernel.tap((event) => {
      if (event.name === 'core.listsChanged') events.push(event);
    });
    server.services.themes.addToken({ name: 'glow', kind: 'size', value: '2px' });
    await server.services.kernel.idle();
    expect(events).toHaveLength(1);
    await expect(
      call(server, 'core.themeTokenDefinitions', undefined, modUser),
    ).resolves.toContainEqual({ name: 'glow', kind: 'size', group: 'own' });
    await server.close();
  });

  it('announces listsChanged when themes change', async () => {
    const server = await setup();
    const events: EventEnvelope[] = [];
    server.services.kernel.tap((event) => {
      if (event.name === 'core.listsChanged') events.push(event);
    });
    server.services.themes.create('Halloween');
    await server.services.kernel.idle();
    expect(events).toHaveLength(1);
    await server.close();
  });

  it('offers Switch stream theme to flows and runs it', async () => {
    const server = await setup();
    const { themes } = server.services;
    const { engine, flows } = server.services.flows;
    const theme = themes.create('Halloween');
    await engine.refresh();
    expect(engine.catalog().steps).toContainEqual(
      expect.objectContaining({ id: 'core.switchTheme', label: 'Switch stream theme' }),
    );
    const switching: Flow = {
      ...flow(FLOW_ID, [{ type: 'manual' }]),
      blocks: [
        {
          id: 'b0001',
          name: 'Switch stream theme',
          type: 'step',
          call: { plugin: 'core', member: 'switchTheme', major: 2 },
          settings: { theme: { kind: 'fixed', value: theme.id } },
          onFailure: { mode: 'stop' },
        },
      ],
    };
    flows.save(switching);
    flows.setEnabled(FLOW_ID, true, null);
    expect(engine.attention(switching)).toBeUndefined();
    await expect(call(server, 'core.runFlow', { flow: FLOW_ID })).resolves.toMatchObject({
      ok: true,
    });
    await vi.waitFor(() => {
      expect(themes.activeId()).toBe(theme.id);
    });
    await server.close();
  });
});

describe('core.render', () => {
  const valuerContract = defineContract({
    id: 'valuer',
    version: '1.0.0',
    rpc: {
      get: {
        kind: 'query',
        output: z.object({ value: z.number() }),
        flow: { label: 'Get the value' },
      },
      say: {
        input: z.object({
          template: z.string(),
          values: z.record(z.string(), z.unknown()),
          types: z.record(z.string(), z.unknown()).optional(),
        }),
        output: z.unknown(),
      },
    },
  });
  const getCalls: unknown[] = [];
  const valuer = definePlugin(valuerContract, {
    dependencies: [coreContract],
    setup: (ctx) => ({
      rpc: {
        get: (_input, meta) => {
          getCalls.push(meta.actor);
          return { value: 7 };
        },
        say: async (input) => await ctx.call('core.render', input),
      },
    }),
  });
  const robin = {
    id: 'u1',
    login: 'robin',
    displayName: 'Robin',
    platform: 'twitch',
    connection: 'twitch:robin',
  };

  async function rendering() {
    const server = await createTestServer({ definitions: { valuer }, startNewPlugins: true });
    const { variables } = server.services.flows;
    variables.save(count);
    variables.save(hugs);
    variables.write(COUNT_ID, 3);
    variables.write(HUGS_ID, 2, { platform: 'twitch', id: 'u1' });
    await server.services.flows.engine.refresh();
    const say = (input: unknown) =>
      server.services.kernel.callFromClient('valuer.say', input, panel(ownerUser));
    return { server, say };
  }

  it('renders with values, variables and plugin values', async () => {
    const { server, say } = await rendering();
    await expect(
      say({
        template: '{user.displayName}: {vars.count}, {vars.hugs}, {valuer.get.value}',
        values: { user: robin },
        types: { user: { kind: 'viewer' } },
      }),
    ).resolves.toEqual({ ok: true, text: 'Robin: 3, 2, 7', warnings: [] });
    expect(getCalls.at(-1)).toEqual({ kind: 'plugin', pluginId: 'valuer' });
    await server.close();
  });

  it('reports parse errors and failing values', async () => {
    const { server, say } = await rendering();
    await expect(say({ template: 'Hi {user', values: {} })).resolves.toMatchObject({
      ok: false,
      error: { code: 'template-failed', message: 'Unclosed {' },
    });
    await expect(say({ template: '{nope.thing}', values: {} })).resolves.toMatchObject({
      ok: false,
      error: { code: 'template-failed' },
    });
    await expect(say({ template: 'Hi {user.nickname}', values: { user: robin } })).resolves.toEqual(
      { ok: true, text: 'Hi ', warnings: ['user.nickname is missing'] },
    );
    await server.close();
  });

  it('renders times with the instance zone', async () => {
    const { server, say } = await rendering();
    server.services.flows.settings.setTimeZone('Europe/Berlin');
    await expect(
      say({
        template: 'Since {since}',
        values: { since: Date.UTC(2026, 9, 25, 19, 30) },
        types: { since: { kind: 'time' } },
      }),
    ).resolves.toEqual({ ok: true, text: 'Since 20:30', warnings: [] });
    await server.close();
  });
});

describe('plugin services', () => {
  const reporterContract = defineContract({
    id: 'reporter',
    version: '1.0.0',
    rpc: {
      zone: { kind: 'query', output: z.unknown() },
      report: {
        input: z.object({ uses: z.record(z.string(), z.array(z.string())) }),
        output: z.unknown(),
      },
    },
  });
  const reporter = definePlugin(reporterContract, {
    dependencies: [coreContract],
    setup: (ctx) => ({
      rpc: {
        zone: async () => await ctx.call('core.instance'),
        report: async ({ uses }) => await ctx.call('core.reportVariableUses', { uses }),
      },
    }),
  });
  const start = async () => {
    const server = await createTestServer({ definitions: { reporter }, startNewPlugins: true });
    const plugin = (name: string, input?: unknown) =>
      server.services.kernel.callFromClient(`reporter.${name}`, input, panel(ownerUser));
    return { server, plugin };
  };

  it('tells plugins the time zone', async () => {
    const { server, plugin } = await start();
    server.services.flows.settings.setTimeZone('Europe/Berlin');
    await expect(plugin('zone')).resolves.toEqual({ timeZone: 'Europe/Berlin' });
    await server.close();
  });

  it('keeps the variable uses plugins report', async () => {
    const { server, plugin } = await start();
    const { pluginUses } = server.services.flows;
    await plugin('report', { uses: { [COUNT_ID]: ['!deaths', '!deaths', '!count'] } });
    expect(pluginUses.usesOf(COUNT_ID)).toEqual(['!count', '!deaths']);
    await plugin('report', { uses: {} });
    expect(pluginUses.usesOf(COUNT_ID)).toEqual([]);
    await plugin('report', { uses: { [COUNT_ID]: ['!deaths'] } });
    await server.services.manager.disable('reporter');
    expect(pluginUses.usesOf(COUNT_ID)).toEqual([]);
    await server.close();
  });
});
