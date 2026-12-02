import { describe, expect, it } from 'vitest';
import { definePlugin } from '@petalbot/sdk';
import { chatContract, counterContract } from '../flows/contracts.ts';
import { modUser, ownerUser } from './fixtures.ts';
import { createTestServer, type TestServer } from './helpers.ts';

const sent: string[] = [];
let optionCalls = 0;

const chat = definePlugin(chatContract, {
  setup: () => ({
    rpc: {
      send: ({ text }) => {
        sent.push(text);
        return { ok: true as const, messageId: `m${String(sent.length)}` };
      },
      timeout: () => ({ ok: true as const }),
      findViewer: ({ connection, name }) => ({
        ok: true as const,
        id: name,
        login: name,
        displayName: name,
        platform: 'twitch',
        connection,
      }),
    },
  }),
});
const counter = definePlugin(counterContract, {
  setup: () => ({
    rpc: {
      get: ({ counter: id }) => (id === 'main' ? { id, name: 'Main', value: 7, step: 1 } : null),
      options: () => {
        optionCalls += 1;
        return [
          { value: 'main', label: 'Main Counter' },
          { value: 'theirs', label: 'Their Counter' },
        ];
      },
      increment: ({ counter: id }) => ({
        ok: true as const,
        counter: { id, name: 'Main', value: 8, step: 1 },
      }),
    },
  }),
});

async function setup(): Promise<TestServer> {
  sent.length = 0;
  const server = await createTestServer({ definitions: { chat, counter }, startNewPlugins: true });
  await server.services.flows.engine.refresh();
  return server;
}

const json = async (response: Response): Promise<Record<string, unknown>> =>
  (await response.json()) as Record<string, unknown>;

const sendBlock = (text: string, name = 'Send chat message') => ({
  id: 'snd1',
  name,
  type: 'step',
  call: { plugin: 'chat', member: 'send', major: 4 },
  settings: {
    target: { kind: 'fixed', value: { connection: 'twitch:robin' } },
    text: { kind: 'text', template: text },
  },
  onFailure: { mode: 'stop' },
});
const manualFlow = (blocks: unknown[] = [sendBlock('hi')], name = 'Greet') => ({
  kind: 'flow',
  name,
  triggers: [{ type: 'manual' }],
  blocks,
});

async function create(server: TestServer, body: unknown = manualFlow()) {
  const response = await server.request('/api/flows', { method: 'POST', body });
  expect(response.status).toBe(201);
  return (await json(response)) as { flow: { id: string }; problems: unknown[] };
}

describe('flows API', () => {
  it('loadChoices calls only used choices', async () => {
    const server = await setup();
    optionCalls = 0;
    await create(server, manualFlow([sendBlock('no counters here')]));
    expect(optionCalls).toBe(0);
    await create(server, manualFlow([sendBlock("Count: {counter.get counter='main counter'}")]));
    expect(optionCalls).toBe(1);
    await server.close();
  });

  it('stores a choice argument typed by its label as its value', async () => {
    const server = await setup();
    const { flow, problems } = (await create(
      server,
      manualFlow([sendBlock("Count: {counter.get counter='main counter'}")]),
    )) as { flow: { id: string; blocks: { settings: { text: unknown } }[] }; problems: unknown[] };
    expect(problems).toEqual([]);
    expect(flow.blocks[0]?.settings.text).toEqual({
      kind: 'text',
      template: "Count: {counter.get counter='main'}",
    });
    const unknown = await create(
      server,
      manualFlow([sendBlock("Count: {counter.get counter='Old name'}")]),
    );
    expect((unknown.problems as { message: string }[]).map((p) => p.message)).toEqual([
      'Counter of Counter: no option "Old name"',
    ]);
    await server.close();
  });

  it('creates, reads, updates and deletes flows', async () => {
    const server = await setup();
    const { flow } = await create(server);
    const read = await json(await server.request(`/api/flows/${flow.id}`));
    expect(read).toMatchObject({
      flow: { name: 'Greet', schemaVersion: 2 },
      enabled: false,
      attention: null,
      problems: [],
    });
    const update = await server.request(`/api/flows/${flow.id}`, {
      method: 'PUT',
      body: { ...(read.flow as object), name: 'Hello' },
    });
    expect(update.status).toBe(200);
    const list = await json(await server.request('/api/flows'));
    expect(list).toMatchObject({
      flows: [{ id: flow.id, name: 'Hello', enabled: false, runsToday: 0 }],
      variables: [],
    });
    expect((await server.request(`/api/flows/${flow.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await server.request(`/api/flows/${flow.id}`)).status).toBe(404);
    await server.close();
  });

  it('saving resolves names and returns problems', async () => {
    const server = await setup();
    const blocks = [
      { ...sendBlock('one'), id: 'snd1', name: 'First' },
      { ...sendBlock('{steps.First.messageId} {steps.Nope.x}'), id: 'snd2', name: 'Second' },
    ];
    const { flow, problems } = await create(server, manualFlow(blocks));
    expect(problems).toMatchObject([
      { blockId: 'snd2', message: 'Unknown step "Nope"', severity: 'error' },
    ]);
    const stored = await json(await server.request(`/api/flows/${flow.id}`));
    expect(JSON.stringify(stored.flow)).toContain('{steps.#snd1.messageId}');
    await server.close();
  });

  it('enables only flows without errors', async () => {
    const server = await setup();
    const { flow: bad } = await create(server, manualFlow([sendBlock('{nope}')]));
    const refused = await server.request(`/api/flows/${bad.id}/enabled`, {
      method: 'PUT',
      body: { enabled: true },
    });
    expect(refused.status).toBe(409);
    expect(await json(refused)).toMatchObject({ error: { code: 'invalid_flow' } });
    const { flow: good } = await create(server);
    const enabled = await server.request(`/api/flows/${good.id}/enabled`, {
      method: 'PUT',
      body: { enabled: true },
    });
    expect(enabled.status).toBe(200);
    expect(await json(enabled)).toMatchObject({ enabled: true, attention: null });
    await server.close();
  });

  it('refuses edits to mods without the edit permissions', async () => {
    const server = await setup();
    const { flow } = await create(server);
    const variable = await json(
      await server.request('/api/flows/variables', {
        method: 'POST',
        body: { name: 'hugs', scope: 'global', type: 'number', default: 0 },
      }),
    );
    const variableId = (variable.variable as { id: string }).id;
    const flowEdits: [string, string, unknown][] = [
      ['POST', '/api/flows', manualFlow()],
      ['PUT', `/api/flows/${flow.id}`, { ...manualFlow(), id: flow.id, schemaVersion: 2 }],
      ['PUT', `/api/flows/${flow.id}/enabled`, { enabled: true }],
      ['POST', `/api/flows/${flow.id}/run`, undefined],
      ['POST', `/api/flows/${flow.id}/test`, { values: {} }],
      [
        'POST',
        '/api/flows/import',
        { file: { format: 'petalbot-flows', version: 1, flows: [], variables: [] } },
      ],
      ['DELETE', `/api/flows/${flow.id}`, undefined],
    ];
    const variableEdits: [string, string, unknown][] = [
      ['POST', '/api/flows/variables', { name: 'x', scope: 'global', type: 'number', default: 0 }],
      ['PUT', `/api/flows/variables/${variableId}/value`, { value: 3 }],
    ];
    const statuses = async (edits: [string, string, unknown][]) => {
      const result: [string, number][] = [];
      for (const [method, path, body] of edits) {
        const response = await server.request(path, {
          method,
          as: modUser,
          ...(body === undefined ? {} : { body }),
        });
        result.push([`${method} ${path}`, response.status]);
      }
      return result.map(([what, status]) => [what, status < 400 ? 'ok' : status]);
    };
    const { permissions } = server.services.kernel;
    permissions.setMods('core.editFlows', false);
    permissions.setMods('core.editVariables', false);
    expect(await statuses(flowEdits)).toEqual(flowEdits.map(([m, p]) => [`${m} ${p}`, 403]));
    expect(await statuses(variableEdits)).toEqual(
      variableEdits.map(([m, p]) => [`${m} ${p}`, 403]),
    );
    // Each permission covers its own routes only.
    permissions.setMods('core.editVariables', true);
    expect(await statuses(variableEdits)).toEqual(
      variableEdits.map(([m, p]) => [`${m} ${p}`, 'ok']),
    );
    expect(
      (await server.request('/api/flows', { method: 'POST', as: modUser, body: manualFlow() }))
        .status,
    ).toBe(403);
    permissions.setMods('core.editFlows', true);
    expect(
      (await server.request('/api/flows', { method: 'POST', as: modUser, body: manualFlow() }))
        .status,
    ).toBe(201);
    for (const method of ['GET', 'PUT']) {
      const response = await server.request('/api/flows/settings', {
        method,
        ...(method === 'PUT' ? { body: { modsMayEdit: true } } : {}),
      });
      expect(response.status).toBe(404);
    }
    await server.close();
  });

  it('lets mods view', async () => {
    const server = await setup();
    await create(server);
    for (const path of ['/api/flows', '/api/flows/catalog', '/api/flows/variables']) {
      expect([path, (await server.request(path, { as: modUser })).status]).toEqual([path, 200]);
    }
    expect((await server.request('/api/flows', { as: 'anonymous' })).status).toBe(401);
    await server.close();
  });

  it('runs a manual flow and shows its runs', async () => {
    const server = await setup();
    const { flow } = await create(server);
    const started = await server.request(`/api/flows/${flow.id}/run`, { method: 'POST' });
    expect(started.status).toBe(200);
    const { runId } = (await json(started)) as { runId: string };
    await server.services.flows.engine.idle();
    expect(sent).toEqual(['hi']);
    const runs = await json(await server.request(`/api/flows/${flow.id}/runs`));
    expect(runs).toMatchObject({ runs: [{ id: runId, status: 'done', actor: 'robin' }] });
    const run = await json(await server.request(`/api/flows/runs/${runId}`));
    expect(run).toMatchObject({
      id: runId,
      record: { trace: [{ blockId: 'snd1', status: 'ok' }] },
    });
    await server.close();
  });

  it('test runs an event flow with the given values', async () => {
    const server = await setup();
    const { flow } = await create(server, {
      kind: 'flow',
      name: 'On change',
      triggers: [{ type: 'event', event: 'counter.changed', major: 4, filter: {} }],
      blocks: [sendBlock('{changed.counter} is {changed.value}')],
    });
    const invalid = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: { values: { value: 'x' } },
    });
    expect(invalid.status).toBe(400);
    const ok = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: { values: { counter: 'main', value: 3, by: 'me' } },
    });
    expect(ok.status).toBe(200);
    await server.services.flows.engine.idle();
    expect(sent).toEqual(['main is 3']);
    await server.close();
  });

  it('tests a draft without storing it', async () => {
    const server = await setup();
    const { flow } = await create(server, manualFlow([sendBlock('old')]));
    const before = await json(await server.request(`/api/flows/${flow.id}`));
    const response = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: { flow: { ...manualFlow([sendBlock('new')]), schemaVersion: 2 } },
    });
    expect(response.status).toBe(200);
    const { runId } = (await json(response)) as { runId: string };
    await server.services.flows.engine.idle();
    expect(sent).toEqual(['new']);
    const run = await json(await server.request(`/api/flows/runs/${runId}`));
    expect(JSON.stringify((run.record as { flow: unknown }).flow)).toContain('new');
    const after = await json(await server.request(`/api/flows/${flow.id}`));
    expect(JSON.stringify(after.flow)).toContain('old');
    expect(after.updatedAt).toBe(before.updatedAt);
    await server.close();
  });

  it('refuses a draft with errors or of another kind', async () => {
    const server = await setup();
    const { flow } = await create(server);
    const broken = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: {
        flow: {
          ...manualFlow([{ ...sendBlock('x'), call: { plugin: 'nope', member: 'x', major: 1 } }]),
          schemaVersion: 2,
        },
      },
    });
    expect(broken.status).toBe(409);
    expect(await json(broken)).toMatchObject({
      error: {
        code: 'invalid_flow',
        message: expect.stringMatching(/^Fix the flow first:/) as string,
      },
    });
    const other = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: {
        flow: { kind: 'subflow', name: 'X', inputs: [], outputs: [], blocks: [], schemaVersion: 2 },
      },
    });
    expect(other.status).toBe(400);
    await server.close();
  });

  const twoEntries = (onlyWhen?: unknown) => ({
    kind: 'flow',
    name: 'Two',
    triggers: [
      { type: 'manual' },
      {
        type: 'event',
        event: 'counter.changed',
        major: 4,
        filter: {},
        ...(onlyWhen === undefined ? {} : { onlyWhen }),
      },
    ],
    blocks: [sendBlock("{trigger.entry}: {changed.value ?? 'none'}")],
  });

  it('tests the second trigger', async () => {
    const server = await setup();
    const { flow } = await create(server, twoEntries());
    const invalid = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: { entry: 2, values: { value: 'x' } },
    });
    expect(invalid.status).toBe(400);
    const ok = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: { entry: 2, values: { counter: 'main', value: 3, by: 'me' } },
    });
    expect(ok.status).toBe(200);
    await server.services.flows.engine.idle();
    expect(sent).toEqual(['2: 3']);
    const missing = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: { entry: 3 },
    });
    expect(missing.status).toBe(400);
    await server.close();
  });

  it('answers wouldSkip for values Only when refuses', async () => {
    const server = await setup();
    const { flow } = await create(
      server,
      twoEntries({
        match: 'all',
        not: false,
        items: [
          {
            left: { kind: 'value', expr: 'changed.value', ifMissing: 'stop' },
            op: 'atLeast',
            right: { kind: 'fixed', value: 10 },
            not: false,
          },
        ],
      }),
    );
    const response = await server.request(`/api/flows/${flow.id}/test`, {
      method: 'POST',
      body: { entry: 2, values: { counter: 'main', value: 3, by: 'me' } },
    });
    const body = (await json(response)) as { runId: string; wouldSkip?: string };
    expect(body.wouldSkip).toBe('changed.value is at least 10');
    await server.services.flows.engine.idle();
    expect(sent).toEqual(['2: 3']);
    const run = await json(await server.request(`/api/flows/runs/${body.runId}`));
    expect(run.record).toMatchObject({ wouldSkip: 'changed.value is at least 10' });
    await server.close();
  });

  it('test runs a subflow with inputs', async () => {
    const server = await setup();
    const sub = await create(server, {
      kind: 'subflow',
      name: 'Double',
      inputs: [{ name: 'amount', type: 'number' }],
      outputs: [{ name: 'doubled', type: 'number' }],
      blocks: [
        {
          id: 'so01',
          name: 'Output',
          type: 'setOutput',
          output: 'doubled',
          value: { kind: 'value', expr: 'amount', ifMissing: 'stop' },
        },
      ],
    });
    const response = await server.request(`/api/flows/${sub.flow.id}/test`, {
      method: 'POST',
      body: { values: { amount: 2 } },
    });
    expect(response.status).toBe(200);
    const { runId } = (await json(response)) as { runId: string };
    await server.services.flows.engine.idle();
    const run = await json(await server.request(`/api/flows/runs/${runId}`));
    expect(run).toMatchObject({ test: true, status: 'done' });
    expect(run.record).toMatchObject({ outputs: { doubled: 2 }, trigger: { amount: 2 } });
    const bad = await server.request(`/api/flows/${sub.flow.id}/test`, {
      method: 'POST',
      body: { values: { amount: 'x' } },
    });
    expect(bad.status).toBe(400);
    await server.close();
  });

  it('answers in_use when deleting a used subflow or variable', async () => {
    const server = await setup();
    const sub = await create(server, {
      kind: 'subflow',
      name: 'Thank',
      inputs: [],
      outputs: [],
      blocks: [],
    });
    await create(
      server,
      manualFlow([
        {
          id: 'rs01',
          name: 'Thank',
          type: 'runSubflow',
          subflow: sub.flow.id,
          inputs: {},
          onFailure: { mode: 'stop' },
        },
      ]),
    );
    const response = await server.request(`/api/flows/${sub.flow.id}`, { method: 'DELETE' });
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ error: { code: 'in_use' } });
    await server.close();
  });

  it('refuses deleting a variable an Only when uses', async () => {
    const server = await setup();
    const created = await json(
      await server.request('/api/flows/variables', {
        method: 'POST',
        body: { name: 'gate', scope: 'global', type: 'yesno', default: false },
      }),
    );
    const variableId = (created.variable as { id: string }).id;
    await create(server, {
      kind: 'flow',
      name: 'Gated',
      triggers: [
        {
          type: 'event',
          event: 'counter.changed',
          major: 4,
          filter: {},
          onlyWhen: {
            match: 'all',
            not: false,
            items: [
              {
                left: { kind: 'value', expr: 'vars.gate', ifMissing: 'stop' },
                op: 'isTrue',
                not: false,
              },
            ],
          },
        },
      ],
      blocks: [],
    });
    const response = await server.request(`/api/flows/variables/${variableId}`, {
      method: 'DELETE',
    });
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ error: { code: 'in_use' } });
    await server.close();
  });

  it('lists skipped today', async () => {
    const server = await setup();
    await create(server);
    const list = await json(await server.request('/api/flows'));
    expect(list.flows).toMatchObject([{ skippedToday: 0 }]);
    await server.close();
  });

  it('keeps variable values per viewer and searches them', async () => {
    const server = await setup();
    const created = await json(
      await server.request('/api/flows/variables', {
        method: 'POST',
        body: { name: 'hugs', scope: 'viewer', type: 'number', default: 0 },
      }),
    );
    const id = (created.variable as { id: string }).id;
    const write = await server.request(`/api/flows/variables/${id}/value`, {
      method: 'PUT',
      body: { value: 4, viewer: { platform: 'twitch', userId: 'u1', displayName: 'Mia' } },
    });
    expect(write.status).toBe(200);
    expect(await json(await server.request(`/api/flows/variables/${id}/values?search=mi`))).toEqual(
      {
        scope: 'viewer',
        values: [{ platform: 'twitch', userId: 'u1', displayName: 'Mia', value: 4 }],
      },
    );
    const wrongType = await server.request(`/api/flows/variables/${id}/value`, {
      method: 'PUT',
      body: { value: 'x', viewer: { platform: 'twitch', userId: 'u1' } },
    });
    expect(wrongType.status).toBe(400);
    await server.close();
  });

  it('sorts per-viewer values by the query', async () => {
    const server = await setup();
    const created = await json(
      await server.request('/api/flows/variables', {
        method: 'POST',
        body: { name: 'hugs', scope: 'viewer', type: 'number', default: 0 },
      }),
    );
    const id = (created.variable as { id: string }).id;
    for (const [userId, displayName, value] of [
      ['u1', 'Mia', 10],
      ['u2', 'Ben', 2],
    ] as const) {
      await server.request(`/api/flows/variables/${id}/value`, {
        method: 'PUT',
        body: { value, viewer: { platform: 'twitch', userId, displayName } },
      });
    }
    const names = async (query: string) => {
      const body = await json(await server.request(`/api/flows/variables/${id}/values?${query}`));
      return (body.values as { displayName: string }[]).map((v) => v.displayName);
    };
    expect(await names('')).toEqual(['Ben', 'Mia']);
    expect(await names('sort=value&dir=asc')).toEqual(['Ben', 'Mia']);
    expect(await names('sort=value&dir=desc')).toEqual(['Mia', 'Ben']);
    expect(await names('sort=viewer&dir=desc')).toEqual(['Mia', 'Ben']);
    expect((await server.request(`/api/flows/variables/${id}/values?sort=amount`)).status).toBe(
      400,
    );
    await server.close();
  });

  it('exports flows with the subflows and variables they use', async () => {
    const server = await setup();
    const variable = await json(
      await server.request('/api/flows/variables', {
        method: 'POST',
        body: { name: 'raids', scope: 'global', type: 'number', default: 0 },
      }),
    );
    const variableId = (variable.variable as { id: string }).id;
    const sub = await create(server, {
      kind: 'subflow',
      name: 'Thank',
      inputs: [],
      outputs: [],
      blocks: [
        {
          id: 'av01',
          name: 'Add',
          type: 'addVariable',
          variable: variableId,
          amount: { kind: 'fixed', value: 1 },
        },
      ],
    });
    const { flow } = await create(
      server,
      manualFlow([
        {
          id: 'rs01',
          name: 'Thank',
          type: 'runSubflow',
          subflow: sub.flow.id,
          inputs: {},
          onFailure: { mode: 'stop' },
        },
      ]),
    );
    const file = await json(
      await server.request('/api/flows/export', {
        method: 'POST',
        body: { flows: [flow.id], variables: [] },
      }),
    );
    expect(file).toMatchObject({ format: 'petalbot-flows', version: 2 });
    expect((file.flows as { id: string }[]).map((f) => f.id).sort()).toEqual(
      [flow.id, sub.flow.id].sort(),
    );
    expect((file.variables as { id: string }[]).map((v) => v.id)).toEqual([variableId]);
    await server.close();
  });

  it('import lists missing references, then creates the flows switched off', async () => {
    const server = await setup();
    const imported = {
      schemaVersion: 2,
      id: '01JEEEEEEEEEEEEEEEEEEEEEEE',
      kind: 'flow',
      name: 'Imported',
      triggers: [{ type: 'manual' }],
      inputs: [],
      outputs: [],
      oneAtATime: false,
      blocks: [
        {
          id: 'inc1',
          name: 'Increment counter',
          type: 'step',
          call: { plugin: 'counter', member: 'increment', major: 4 },
          settings: { counter: { kind: 'fixed', value: 'theirs' } },
          onFailure: { mode: 'stop' },
        },
        { ...sendBlock('x'), id: 'tw01', call: { plugin: 'twitch', member: 'shoutout', major: 1 } },
      ],
    };
    const file = { format: 'petalbot-flows', version: 2, flows: [imported], variables: [] };
    const first = await json(
      await server.request('/api/flows/import', { method: 'POST', body: { file } }),
    );
    expect((first.missing as { key: string }[]).map((m) => m.key)).toEqual([
      'block:twitch.shoutout',
    ]);
    const second = await json(
      await server.request('/api/flows/import', {
        method: 'POST',
        body: {
          file,
          bindings: {
            'block:twitch.shoutout': 'chat.send',
            'choice:counter.options:theirs': 'main',
          },
        },
      }),
    );
    expect(second).toEqual({ created: { flows: ['01JEEEEEEEEEEEEEEEEEEEEEEE'], variables: [] } });
    const stored = await json(await server.request('/api/flows/01JEEEEEEEEEEEEEEEEEEEEEEE'));
    expect(stored).toMatchObject({ enabled: false });
    expect(JSON.stringify(stored.flow)).toContain('"value":"main"');
    await server.close();
  });

  it('import keeps ids unless taken', async () => {
    const server = await setup();
    const { flow } = await create(server);
    const existing = await json(await server.request(`/api/flows/${flow.id}`));
    const file = { format: 'petalbot-flows', version: 2, flows: [existing.flow], variables: [] };
    const result = await json(
      await server.request('/api/flows/import', { method: 'POST', body: { file } }),
    );
    const created = (result.created as { flows: string[] }).flows;
    expect(created).toHaveLength(1);
    expect(created[0]).not.toBe(flow.id);
    await server.close();
  });

  it('imports a version 1 file', async () => {
    const server = await setup();
    const old = {
      schemaVersion: 1,
      id: '01JEEEEEEEEEEEEEEEEEEEEEEE',
      kind: 'flow',
      name: 'Old',
      trigger: { type: 'manual' },
      inputs: [],
      outputs: [],
      oneAtATime: false,
      blocks: [sendBlock('hi')],
    };
    const file = { format: 'petalbot-flows', version: 1, flows: [old], variables: [] };
    const result = await json(
      await server.request('/api/flows/import', { method: 'POST', body: { file } }),
    );
    expect(result).toEqual({ created: { flows: [old.id], variables: [] } });
    const stored = await json(await server.request(`/api/flows/${old.id}`));
    expect(stored.flow).toMatchObject({ schemaVersion: 2, triggers: [{ type: 'manual' }] });
    expect(stored.flow).not.toHaveProperty('trigger');
    await server.close();
  });

  it('lists the triggers of flows', async () => {
    const server = await setup();
    await create(server);
    const list = await json(await server.request('/api/flows'));
    expect(list.flows).toMatchObject([{ triggers: [{ type: 'manual' }] }]);
    expect((list.flows as object[])[0]).not.toHaveProperty('trigger');
    await server.close();
  });

  it('previews templates with samples and warnings', async () => {
    const server = await setup();
    const response = await server.request('/api/flows/preview', {
      method: 'POST',
      body: {
        template: "Hi {user.displayName}, {counter.get.value counter='main'} {missing.thing}",
        samples: {
          user: {
            id: 'u1',
            login: 'mia',
            displayName: 'Mia',
            platform: 'twitch',
            connection: 'twitch:robin',
          },
        },
      },
    });
    expect(await json(response)).toEqual({
      text: 'Hi Mia, 7 ',
      warnings: ['missing.thing is missing'],
      errors: [],
    });
    const broken = await json(
      await server.request('/api/flows/preview', {
        method: 'POST',
        body: { template: 'Hi {user', samples: {} },
      }),
    );
    expect(broken).toMatchObject({ text: '', errors: [{ message: 'Unclosed {' }] });
    await server.close();
  });

  it('previews variables by name', async () => {
    const server = await setup();
    server.services.flows.variables.save({
      id: '01JDDDDDDDDDDDDDDDDDDDDDDD',
      name: 'deaths',
      scope: 'global',
      type: 'number',
      default: 0,
      resetOnLive: false,
    });
    server.services.flows.variables.write('01JDDDDDDDDDDDDDDDDDDDDDDD', 3);
    const response = await server.request('/api/flows/preview', {
      method: 'POST',
      body: { template: 'Deaths: {vars.deaths}', samples: {} },
    });
    expect(await json(response)).toEqual({ text: 'Deaths: 3', warnings: [], errors: [] });
    await server.close();
  });

  it('previews times with their types', async () => {
    const server = await setup();
    server.services.flows.settings.setTimeZone('Europe/Berlin');
    const response = await server.request('/api/flows/preview', {
      method: 'POST',
      body: {
        template: 'At {t}',
        samples: { t: Date.UTC(2026, 9, 25, 19, 30) },
        types: { t: { kind: 'time' } },
      },
    });
    expect(await json(response)).toEqual({ text: 'At 20:30', warnings: [], errors: [] });
    await server.close();
  });

  it('applies the origin check', async () => {
    const server = await setup();
    const response = await server.request('/api/flows', {
      method: 'POST',
      body: manualFlow(),
      origin: null,
    });
    expect(response.status).toBe(403);
    await server.close();
  });
  const counterFlow = (filter: Record<string, unknown> = { counter: 'r1' }) => ({
    kind: 'flow',
    name: 'On change',
    triggers: [{ type: 'event', event: 'counter.changed', major: 4, filter }],
    blocks: [],
  });
  const recent = (server: TestServer, trigger: unknown, options: { as?: typeof modUser } = {}) =>
    server.request('/api/flows/recent-events', { method: 'POST', body: { trigger }, ...options });
  const logEvent = (server: TestServer, n: number, payload: unknown, name = 'counter.changed') => {
    server.services.eventLog.record({
      id: `01J000000000000000000000${String(n).padStart(2, '0')}`,
      name,
      payload,
      source: 'counter',
      timestamp: 1000 + n,
      depth: 0,
    });
  };

  it('lists recent events matching the filter', async () => {
    const server = await setup();
    logEvent(server, 1, {
      counter: 'r1',
      value: 1,
      by: 'a',
      text: 'first',
      user: { displayName: 'Ann' },
    });
    logEvent(server, 2, { counter: 'r2', value: 2, by: 'b' });
    logEvent(server, 3, {
      counter: 'r1',
      value: 3,
      by: 'c',
      text: 'third',
      user: { displayName: 'Bob' },
    });
    logEvent(server, 4, { text: 'other' }, 'chat.message');
    const response = await recent(server, counterFlow().triggers[0]);
    expect(response.status).toBe(200);
    const { events } = (await json(response)) as { events: Record<string, unknown>[] };
    expect(events.map((e) => [e.summary, e.who, e.timestamp])).toEqual([
      ['third', 'Bob', 1003],
      ['first', 'Ann', 1001],
    ]);
    expect(events[0]?.payload).toMatchObject({ counter: 'r1', value: 3 });
    await server.close();
  });

  it('summarizes recent events without text by the trigger label', async () => {
    const server = await setup();
    logEvent(server, 1, { counter: 'r1', value: 1, by: 'a' });
    const { events } = (await json(await recent(server, counterFlow({}).triggers[0]))) as {
      events: Record<string, unknown>[];
    };
    expect(events).toHaveLength(1);
    expect(events[0]).not.toHaveProperty('who');
    expect(events[0]).toMatchObject({ timestamp: 1001, summary: 'Counter changed' });
    await server.close();
  });

  it('refuses recent events to mods without Edit flows', async () => {
    const server = await setup();
    server.services.kernel.permissions.setMods('core.editFlows', false);
    const response = await recent(server, counterFlow().triggers[0], { as: modUser });
    expect(response.status).toBe(403);
    await server.close();
  });

  it('answers conflict for recent events of a schedule trigger', async () => {
    const server = await setup();
    const response = await recent(server, {
      type: 'schedule',
      everyMinutes: 5,
      onlyWhileLive: false,
    });
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({
      error: { code: 'conflict', message: 'Only event triggers have recent events' },
    });
    await server.close();
  });
  it('returns updatedAt and changes it on save', async () => {
    const server = await setup();
    const created = (await create(server)) as unknown as {
      flow: { id: string };
      updatedAt: number;
    };
    expect(created.updatedAt).toEqual(expect.any(Number));
    const before = (await json(await server.request(`/api/flows/${created.flow.id}`))).updatedAt;
    expect(before).toBe(created.updatedAt);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const saved = await json(
      await server.request(`/api/flows/${created.flow.id}`, {
        method: 'PUT',
        body: { ...manualFlow(), name: 'Renamed', schemaVersion: 2 },
      }),
    );
    expect(saved.updatedAt).toBeGreaterThan(created.updatedAt);
    const after = await json(await server.request(`/api/flows/${created.flow.id}`));
    expect(after.updatedAt).toBe(saved.updatedAt);
    await server.close();
  });

  it('lists which flows use a variable', async () => {
    const server = await setup();
    const variable = (await json(
      await server.request('/api/flows/variables', {
        method: 'POST',
        body: { name: 'hugs', scope: 'global', type: 'number', default: 0 },
      }),
    )) as { variable: { id: string } };
    const { flow } = await create(
      server,
      manualFlow([
        {
          id: 'set1',
          name: 'Set hugs',
          type: 'setVariable',
          variable: variable.variable.id,
          value: { kind: 'fixed', value: 3 },
          onFailure: { mode: 'stop' },
        },
      ]),
    );
    const list = (await json(await server.request('/api/flows'))) as {
      variables: { id: string; usedBy: string[] }[];
    };
    expect(list.variables).toMatchObject([{ id: variable.variable.id, usedBy: [flow.id] }]);
    await server.close();
  });
  it('lists and protects variables plugins use', async () => {
    const server = await setup();
    const variable = (await json(
      await server.request('/api/flows/variables', {
        method: 'POST',
        body: { name: 'deaths', scope: 'global', type: 'number', default: 0 },
      }),
    )) as { variable: { id: string } };
    const id = variable.variable.id;
    server.services.flows.pluginUses.report('commands', { [id]: ['!deaths'] });
    const list = (await json(await server.request('/api/flows'))) as {
      variables: { id: string; usedBy: string[]; usedByPlugins: string[] }[];
    };
    expect(list.variables).toMatchObject([{ id, usedBy: [], usedByPlugins: ['!deaths'] }]);
    const response = await server.request(`/api/flows/variables/${id}`, { method: 'DELETE' });
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({
      error: { code: 'in_use', message: expect.stringContaining('!deaths') as string },
    });
    await server.close();
  });

  it('lists the inputs and outputs of subflows', async () => {
    const server = await setup();
    const { flow } = await create(server, {
      kind: 'subflow',
      name: 'Thank',
      inputs: [{ name: 'amount', type: 'number' }],
      outputs: [{ name: 'said', type: 'text' }],
      blocks: [],
    });
    const list = (await json(await server.request('/api/flows'))) as {
      flows: { id: string; inputs: unknown[]; outputs: unknown[] }[];
    };
    expect(list.flows).toMatchObject([
      {
        id: flow.id,
        inputs: [{ name: 'amount', type: 'number' }],
        outputs: [{ name: 'said', type: 'text' }],
      },
    ]);
    await server.close();
  });
});

describe('flows API mods switches', () => {
  it('changes the mods switch of flows and variables as owner only', async () => {
    const server = await setup();
    const { flow } = await create(server);
    const put = (path: string, as = ownerUser) =>
      server.request(path, { method: 'PUT', body: { modsMayUse: true }, as });
    expect((await put(`/api/flows/${flow.id}/mods`, modUser)).status).toBe(403);
    const changed = await put(`/api/flows/${flow.id}/mods`);
    expect(changed.status).toBe(200);
    expect(await json(changed)).toEqual({ modsMayUse: true });
    const list = (await json(await server.request('/api/flows'))) as {
      flows: { id: string; modsMayUse: boolean }[];
      variables: { id: string; modsMayUse: boolean }[];
    };
    expect(list.flows.find((row) => row.id === flow.id)?.modsMayUse).toBe(true);
    expect(await json(await server.request(`/api/flows/${flow.id}`))).toMatchObject({
      modsMayUse: true,
    });

    const created = await server.request('/api/flows/variables', {
      method: 'POST',
      body: { name: 'hydrate', scope: 'global', type: 'number', default: 0 },
    });
    const { variable } = (await json(created)) as { variable: { id: string } };
    const variables = async () =>
      (
        (await json(await server.request('/api/flows/variables'))) as {
          variables: { id: string; modsMayUse: boolean }[];
        }
      ).variables;
    expect((await variables())[0]?.modsMayUse).toBe(true);
    const off = await server.request(`/api/flows/variables/${variable.id}/mods`, {
      method: 'PUT',
      body: { modsMayUse: false },
    });
    expect(await json(off)).toEqual({ modsMayUse: false });
    expect((await variables())[0]?.modsMayUse).toBe(false);
    expect(
      (
        await server.request(`/api/flows/variables/${variable.id}/mods`, {
          method: 'PUT',
          body: { modsMayUse: true },
          as: modUser,
        })
      ).status,
    ).toBe(403);
    expect((await put('/api/flows/nope/mods')).status).toBe(404);

    const file = await json(
      await server.request('/api/flows/export', {
        method: 'POST',
        body: { flows: [flow.id], variables: [variable.id] },
      }),
    );
    expect(JSON.stringify(file)).not.toContain('modsMayUse');
    await server.close();
  });
});
