import { describe, expect, it, vi } from 'vitest';
import { buildCatalog, type Block, type Flow, type Setting, type Variable } from '@petalbot/flows';
import { PluginUnavailableError, RpcTimeoutError } from '@petalbot/sdk';
import {
  DEFAULT_LIMITS,
  executeFlow,
  type ExecuteOptions,
  type TraceEntry,
} from '../../src/flows/executor.ts';
import { createScope } from '../../src/flows/scope.ts';
import { VariableStore } from '../../src/flows/variable-store.ts';
import { openDatabase } from '../../src/storage/database.ts';
import { chatContract, counterContract, streamContract } from './contracts.ts';

const catalog = buildCatalog([
  { contract: chatContract, running: true },
  { contract: streamContract, running: true },
  { contract: counterContract, running: true },
]);
const source = { platform: 'twitch', connection: 'twitch:robin' };
const message = {
  id: 'm1',
  source,
  user: { id: 'u1', login: 'mia', displayName: 'Mia' },
  text: 'hello',
  timestamp: 5,
  fromBot: false,
};
const hugs: Variable = {
  id: '01JCCCCCCCCCCCCCCCCCCCCCCC',
  name: 'hugs',
  scope: 'viewer',
  type: 'number',
  default: 0,
  resetOnLive: false,
};
const SUBFLOW_ID = '01JBBBBBBBBBBBBBBBBBBBBBBB';

const fixed = (value: unknown): Setting => ({ kind: 'fixed', value });
const value = (expr: string): Setting => ({ kind: 'value', expr, ifMissing: 'stop' });
const text = (template: string): Setting => ({ kind: 'text', template });
const counter = { id: 'main', name: 'Main', value: 1, step: 1 };

let blockCount = 0;
function step(
  call: string,
  settings: Record<string, Setting>,
  extra: Partial<Extract<Block, { type: 'step' }>> = {},
): Block {
  const [plugin = '', member = ''] = call.split('.');
  const found = catalog.steps.find((s) => s.id === call);
  blockCount += 1;
  return {
    id: `b${String(blockCount).padStart(3, '0')}`,
    name: found?.label ?? call,
    type: 'step',
    call: {
      plugin,
      member,
      major: Number(catalog.plugins.find((p) => p.id === plugin)?.version.split('.')[0]),
    },
    settings,
    onFailure: { mode: 'stop' },
    ...extra,
  };
}
const send = (t: string, extra: Partial<Extract<Block, { type: 'step' }>> = {}) =>
  step('chat.send', { target: value('connection'), text: text(t) }, extra);
const increment = (extra: Partial<Extract<Block, { type: 'step' }>> = {}) =>
  step('counter.increment', { counter: fixed('main') }, extra);

function flow(blocks: Block[], kind: 'flow' | 'subflow' = 'flow'): Flow {
  return {
    schemaVersion: 2,
    id: kind === 'flow' ? '01JAAAAAAAAAAAAAAAAAAAAAAA' : SUBFLOW_ID,
    kind,
    name: 'Test',
    triggers:
      kind === 'flow' ? [{ type: 'event', event: 'chat.message', major: 4, filter: {} }] : [],
    inputs: kind === 'subflow' ? [{ name: 'amount', type: 'number' }] : [],
    outputs: kind === 'subflow' ? [{ name: 'total', type: 'number' }] : [],
    oneAtATime: false,
    blocks,
  };
}

type Handler = (input: unknown) => unknown;

function setup(handlers: Record<string, Handler> = {}, options: Partial<ExecuteOptions> = {}) {
  const calls: { name: string; input: unknown }[] = [];
  const call = vi.fn(async (name: string, input: unknown) => {
    calls.push({ name, input });
    const handler = handlers[name];
    if (!handler) throw new Error(`no handler for ${name}`);
    return await Promise.resolve().then(() => handler(input));
  });
  const variables = new VariableStore(openDatabase(':memory:'));
  variables.save(hugs);
  const trigger = catalog.triggers.find((t) => t.id === 'chat.message');
  if (!trigger) throw new Error('no trigger');
  const scope = createScope({ catalog, trigger, payload: message, call, variables });
  const sleeps: number[] = [];
  const run = (stored: Flow, subflows: Flow[] = []) =>
    executeFlow(stored, scope, {
      signal: new AbortController().signal,
      limits: DEFAULT_LIMITS,
      subflows: (id) => subflows.find((f) => f.id === id),
      depth: 0,
      now: () => 0,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      ...options,
    });
  return { run, calls, sleeps, variables };
}

const sent = {
  'chat.send': (input: unknown) => ({
    ok: true,
    messageId: `sent:${(input as { text: string }).text}`,
  }),
};
const notFound = {
  ok: false,
  reason: 'not-found',
  error: { code: 'counter-not-found', counterId: 'main' },
  message: 'No counter "main"',
};
const rateLimited = {
  ok: false,
  reason: 'rate-limited',
  error: { code: 'rate-limited', retryAfterMs: 1 },
};
const ids = (trace: readonly TraceEntry[]) =>
  trace.map((entry) => `${entry.blockId}:${entry.status}`);

describe('executeFlow', () => {
  it('runs steps in order and exposes outputs', async () => {
    const { run, calls } = setup({
      ...sent,
      'counter.increment': () => ({ ok: true, counter: { ...counter, value: 2 } }),
    });
    const inc = increment();
    const result = await run(flow([inc, send(`Now {steps.#${inc.id}.counter.value}`)]));
    expect(result).toMatchObject({ status: 'done', summary: 'Done' });
    expect(calls.map((c) => c.input)).toEqual([
      { counter: 'main' },
      { target: { connection: 'twitch:robin' }, text: 'Now 2' },
    ]);
  });

  it('stops on failure by default', async () => {
    const { run, calls } = setup({ ...sent, 'counter.increment': () => notFound });
    const result = await run(flow([increment(), send('after')]));
    expect(result).toMatchObject({
      status: 'unfinished',
      summary: 'Stopped at Increment counter: No counter "main"',
    });
    expect(calls).toHaveLength(1);
    expect(ids(result.record.trace).map((s) => s.split(':')[1])).toEqual(['failed', 'skipped']);
  });

  it('continues when asked to', async () => {
    const { run, calls } = setup({ ...sent, 'counter.increment': () => notFound });
    const result = await run(flow([increment({ onFailure: { mode: 'continue' } }), send('after')]));
    expect(result.status).toBe('done');
    expect(calls).toHaveLength(2);
  });

  it('runs a query step and exposes its output', async () => {
    const robin = {
      id: 'u2',
      login: 'robin',
      displayName: 'robin',
      platform: 'twitch',
      connection: 'twitch:robin',
    };
    const { run, calls } = setup({ ...sent, 'chat.findViewer': () => ({ ok: true, ...robin }) });
    const find = step('chat.findViewer', { connection: value('connection'), name: fixed('robin') });
    const result = await run(flow([find, send(`Hi {steps.#${find.id}.viewer.displayName}`)]));
    expect(result.status).toBe('done');
    expect(calls[1]?.input).toMatchObject({ text: 'Hi robin' });
    expect(result.record.trace[0]?.outputs).toEqual({ viewer: robin });
  });

  it('fails a query step on its declared failure', async () => {
    const missing = {
      ok: false,
      reason: 'not-found',
      error: { code: 'viewer-not-found', name: 'robin' },
      message: 'No viewer "robin"',
    };
    const { run, calls } = setup({ ...sent, 'chat.findViewer': () => missing });
    const find = (onFailure: Extract<Block, { type: 'step' }>['onFailure']) =>
      step(
        'chat.findViewer',
        { connection: value('connection'), name: fixed('robin') },
        {
          onFailure,
        },
      );
    const continued = await run(flow([find({ mode: 'continue' }), send('after')]));
    expect(continued.status).toBe('done');
    expect(ids(continued.record.trace).map((s) => s.split(':')[1])).toEqual(['failed', 'ok']);
    const handled = await run(
      flow([find({ mode: 'handle', blocks: [send('sorry')] }), send('after')]),
    );
    expect(handled).toMatchObject({
      status: 'outcome',
      summary: 'Ended early at Find viewer: No viewer "robin"',
    });
    expect(calls.map((c) => c.name)).toEqual([
      'chat.findViewer',
      'chat.send',
      'chat.findViewer',
      'chat.send',
    ]);
  });

  it('runs a failure path, then stops', async () => {
    const { run, calls } = setup({ ...sent, 'counter.increment': () => notFound });
    const result = await run(
      flow([increment({ onFailure: { mode: 'handle', blocks: [send('sorry')] } }), send('after')]),
    );
    expect(result).toMatchObject({
      status: 'outcome',
      summary: 'Ended early at Increment counter: No counter "main"',
    });
    expect(calls.map((c) => c.name)).toEqual(['counter.increment', 'chat.send']);
  });

  it('makes the run an error for error reasons, even when handled', async () => {
    const failed = {
      ok: false,
      reason: 'platform-error',
      error: { code: 'send-failed' },
      message: 'Twitch said no',
    };
    const { run } = setup({ 'chat.send': () => failed });
    const result = await run(flow([send('hi', { onFailure: { mode: 'continue' } })]));
    expect(result).toMatchObject({
      status: 'error',
      summary: 'Error at Send chat message: Twitch said no',
    });
  });

  it('reports thrown errors as errors', async () => {
    const { run } = setup({
      'counter.increment': () => {
        throw new PluginUnavailableError('counter');
      },
    });
    await expect(run(flow([increment()]))).resolves.toMatchObject({
      status: 'error',
      summary: 'Error at Increment counter: Plugin counter is not running',
    });
  });

  it('errors when the plugin stopped mid-run', async () => {
    let running = true;
    const { run } = setup({
      ...sent,
      'counter.increment': () => {
        if (!running) throw new PluginUnavailableError('counter');
        running = false;
        return { ok: true, counter };
      },
    });
    const result = await run(flow([increment(), send('mid'), increment()]));
    expect(result.status).toBe('error');
    expect(ids(result.record.trace).map((s) => s.split(':')[1])).toEqual(['ok', 'ok', 'failed']);
  });

  it('says a timed-out step may have happened anyway and never retries it', async () => {
    const { run, calls } = setup({
      'chat.send': () => {
        throw new RpcTimeoutError('chat.send', 15_000);
      },
    });
    const result = await run(flow([send('hi', { retry: { times: 3 } })]));
    expect(result.summary).toBe(
      'Error at Send chat message: RPC "chat.send" timed out after 15000 ms (it may have happened anyway)',
    );
    expect(calls).toHaveLength(1);
  });

  it('retries rate-limited up to N times, waiting 1 s x attempt', async () => {
    let attempts = 0;
    const { run, sleeps } = setup({
      'chat.send': () => {
        attempts += 1;
        return attempts < 3 ? rateLimited : { ok: true, messageId: 'x' };
      },
    });
    await expect(run(flow([send('hi', { retry: { times: 2 } })]))).resolves.toMatchObject({
      status: 'done',
    });
    expect(sleeps).toEqual([1000, 2000]);
  });

  it('retries a plugin that is not running yet', async () => {
    let attempts = 0;
    const { run } = setup({
      'chat.send': () => {
        attempts += 1;
        if (attempts === 1) throw new PluginUnavailableError('chat');
        return { ok: true, messageId: 'x' };
      },
    });
    await expect(run(flow([send('hi', { retry: { times: 1 } })]))).resolves.toMatchObject({
      status: 'done',
    });
  });

  it('does not retry other failures', async () => {
    const { run, calls } = setup({
      'chat.send': () => ({ ok: false, reason: 'forbidden', error: { code: 'send-vetoed' } }),
    });
    await run(flow([send('hi', { retry: { times: 3 } })]));
    expect(calls).toHaveLength(1);
  });

  it('stops with a missing value as an outcome', async () => {
    const { run, calls } = setup(sent);
    const result = await run(
      flow([
        step('chat.send', { target: value('connection'), text: value('message.replyTo.text') }),
      ]),
    );
    expect(result).toMatchObject({
      status: 'unfinished',
      summary: 'Stopped at Send chat message: message.replyTo.text is missing',
    });
    expect(calls).toHaveLength(0);
  });

  const ifBlock = (
    items: unknown[],
    then: Block[],
    otherwise: Block[],
    extra: object = {},
  ): Block =>
    ({
      id: 'if01',
      name: 'Check',
      type: 'if',
      condition: { match: 'all', not: false, items },
      then,
      else: otherwise,
      onFailure: { mode: 'stop' },
      ...extra,
    }) as Block;
  const check = (left: Setting, op: string, right?: Setting, not = false) => ({
    left,
    op,
    ...(right ? { right } : {}),
    not,
  });

  it('takes Then or Else', async () => {
    const { run, calls } = setup(sent);
    await run(
      flow([
        ifBlock(
          [check(value('message.text'), 'equals', fixed('HELLO'))],
          [send('yes')],
          [send('no')],
        ),
      ]),
    );
    await run(
      flow([
        ifBlock(
          [check(value('message.text'), 'equals', fixed('bye'))],
          [send('yes')],
          [send('no')],
        ),
      ]),
    );
    expect(calls.map((c) => (c.input as { text: string }).text)).toEqual(['yes', 'no']);
  });

  it('combines checks with all, any, not and nested groups', async () => {
    const { run, calls } = setup(sent);
    const items = [
      {
        match: 'any',
        not: false,
        items: [
          check(value('message.text'), 'startsWith', fixed('he')),
          check(value('message.text'), 'equals', fixed('x')),
        ],
      },
      check(value('message.timestamp'), 'atLeast', fixed(5)),
      check(value('message.text'), 'contains', fixed('zzz'), true),
      check(value('message.text'), 'matches', fixed('^h.l+o$')),
      check(value('message.timestamp'), 'multipleOf', fixed(5)),
      check(value('message.fromBot'), 'isTrue', undefined, true),
      check(value('message.replyTo'), 'isSet', undefined, true),
    ];
    await run(flow([ifBlock(items, [send('yes')], [send('no')])]));
    expect(calls.map((c) => (c.input as { text: string }).text)).toEqual(['yes']);
  });

  it('fails the If when a check value cannot be read', async () => {
    const { run, calls } = setup({
      ...sent,
      'counter.get': () => {
        throw new PluginUnavailableError('counter');
      },
    });
    const result = await run(
      flow([
        ifBlock(
          [check(value("counter.get.value counter='main'"), 'atLeast', fixed(1))],
          [send('yes')],
          [send('no')],
          {
            onFailure: { mode: 'handle', blocks: [send('refund')] },
          },
        ),
      ]),
    );
    expect(calls.map((c) => c.name)).toEqual(['counter.get', 'chat.send']);
    expect((calls[1]?.input as { text: string }).text).toBe('refund');
    expect(result.status).toBe('error');
  });

  it('loops over a list with item and index', async () => {
    const { run, calls } = setup(sent);
    const loop: Block = {
      id: 'fe01',
      name: 'Each',
      type: 'forEach',
      list: fixed(['a', 'b']),
      body: [send('{steps.#fe01.index}:{steps.#fe01.item}')],
    };
    await run(flow([loop]));
    expect(calls.map((c) => (c.input as { text: string }).text)).toEqual(['0:a', '1:b']);
  });

  it('refuses lists over 100 items', async () => {
    const { run } = setup(sent);
    const loop: Block = {
      id: 'fe01',
      name: 'Each',
      type: 'forEach',
      list: fixed(Array.from({ length: 101 }, () => 'x')),
      body: [],
    };
    await expect(run(flow([loop]))).resolves.toMatchObject({
      status: 'error',
      summary: 'Error at Each: The list has more than 100 items',
    });
  });

  it('repeats a body', async () => {
    const { run, calls } = setup(sent);
    await run(
      flow([
        {
          id: 'rp01',
          name: 'Thrice',
          type: 'repeat',
          times: fixed(3),
          body: [send('{steps.#rp01.index}')],
        },
      ]),
    );
    expect(calls.map((c) => (c.input as { text: string }).text)).toEqual(['0', '1', '2']);
  });

  it('waits the given seconds, at most an hour', async () => {
    const { run, sleeps } = setup();
    await run(
      flow([
        { id: 'w001', name: 'Wait', type: 'wait', seconds: fixed(2) },
        { id: 'w002', name: 'Wait', type: 'wait', seconds: fixed(99_999) },
      ]),
    );
    expect(sleeps).toEqual([2000, 3_600_000]);
  });

  it('ends done at a Stop block', async () => {
    const { run, calls } = setup(sent);
    const result = await run(flow([{ id: 'st01', name: 'Stop', type: 'stop' }, send('never')]));
    expect(result.status).toBe('done');
    expect(calls).toHaveLength(0);
  });

  it('ends as an outcome at Fail with reason', async () => {
    const { run } = setup();
    await expect(
      run(
        flow([{ id: 'fa01', name: 'Fail', type: 'fail', reason: text('No {user.displayName}') }]),
      ),
    ).resolves.toMatchObject({
      status: 'outcome',
      summary: 'No Mia',
    });
  });

  const subflow = (blocks: Block[]) => flow(blocks, 'subflow');
  const runSub = (inputs: Record<string, Setting>, extra: object = {}): Block => ({
    id: 'rs01',
    name: 'Thank',
    type: 'runSubflow',
    subflow: SUBFLOW_ID,
    inputs,
    onFailure: { mode: 'stop' },
    ...extra,
  });

  it('runs a subflow with inputs by value and returns its outputs', async () => {
    const { run, calls } = setup(sent);
    const inner = subflow([
      step('chat.send', {
        target: fixed({ connection: 'twitch:robin' }),
        text: text("got {amount}; user is {user.displayName ?? 'nobody'}"),
      }),
      { id: 'so01', name: 'Out', type: 'setOutput', output: 'total', value: value('amount') },
    ]);
    const result = await run(
      flow([runSub({ amount: fixed(5) }), send('total {steps.#rs01.total}')]),
      [inner],
    );
    expect(result.status).toBe('done');
    expect(calls.map((c) => (c.input as { text: string }).text)).toEqual([
      'got 5; user is nobody',
      'total 5',
    ]);
    expect(result.record.trace[0]?.lanes?.subflow).toHaveLength(2);
  });

  it('fails the Run subflow step when the subflow fails', async () => {
    const { run } = setup();
    const inner = subflow([{ id: 'fa01', name: 'Fail', type: 'fail', reason: text('not enough') }]);
    await expect(run(flow([runSub({ amount: fixed(1) })]), [inner])).resolves.toMatchObject({
      status: 'unfinished',
      summary: 'Stopped at Thank: not enough',
    });
  });

  it('fails clearly when the subflow is gone or its inputs no longer fit', async () => {
    const { run } = setup();
    await expect(run(flow([runSub({ amount: fixed(1) })]))).resolves.toMatchObject({
      status: 'error',
      summary: 'Error at Thank: Subflow Thank: it no longer exists',
    });
    const inner = subflow([]);
    await expect(run(flow([runSub({})]), [inner])).resolves.toMatchObject({
      status: 'error',
      summary: 'Error at Thank: Subflow Thank: Amount needs a value',
    });
  });

  it('limits subflow depth to 16', async () => {
    const { run } = setup();
    const recursive = subflow([runSub({ amount: fixed(1) })]);
    const result = await run(flow([runSub({ amount: fixed(1) })]), [recursive]);
    expect(result.status).toBe('error');
    expect(JSON.stringify(result.record.trace)).toContain('Subflows are nested deeper than 16');
  });

  it('stops after 1000 steps', async () => {
    const { run } = setup({ ...sent });
    const loop: Block = {
      id: 'rp01',
      name: 'Many',
      type: 'repeat',
      times: fixed(100),
      body: [
        {
          id: 'rp02',
          name: 'More',
          type: 'repeat',
          times: fixed(100),
          body: [{ id: 'w001', name: 'Wait', type: 'wait', seconds: fixed(0) }],
        },
      ],
    };
    await expect(run(flow([loop]))).resolves.toMatchObject({
      status: 'error',
      summary: 'Error at Wait: Too many steps (more than 1000)',
    });
  });

  it('ends an aborted run as an error', async () => {
    const controller = new AbortController();
    const { run } = setup(
      {},
      {
        signal: controller.signal,
        sleep: () => {
          controller.abort();
          return Promise.resolve();
        },
      },
    );
    await expect(
      run(
        flow([
          { id: 'w001', name: 'Wait', type: 'wait', seconds: fixed(1) },
          { id: 'st01', name: 'Stop', type: 'stop' },
        ]),
      ),
    ).resolves.toMatchObject({
      status: 'error',
      summary: 'Took longer than 6 hours',
    });
  });

  it('sets, adds and resets variables globally and per viewer', async () => {
    const { run, variables } = setup();
    await run(
      flow([
        {
          id: 'sv01',
          name: 'Set',
          type: 'setVariable',
          variable: hugs.id,
          viewer: value('user'),
          value: fixed(3),
        },
        {
          id: 'av01',
          name: 'Add',
          type: 'addVariable',
          variable: hugs.id,
          viewer: value('user'),
          amount: fixed(2),
        },
      ]),
    );
    const mia = { platform: 'twitch', id: 'u1' };
    expect(variables.read(hugs.id, mia)).toBe(5);
    await run(
      flow([
        {
          id: 'rv01',
          name: 'Reset',
          type: 'resetVariable',
          variable: hugs.id,
          viewer: value('user'),
        },
      ]),
    );
    expect(variables.read(hugs.id, mia)).toBe(0);
  });

  it('never writes the global value of a per-viewer variable', async () => {
    const { run, variables } = setup();
    const result = await run(
      flow([
        {
          id: 'sv01',
          name: 'Set',
          type: 'setVariable',
          variable: hugs.id,
          viewer: { kind: 'value', expr: 'message.replyTo.user', ifMissing: 'empty' },
          value: fixed(3),
        },
      ]),
    );
    expect(result.status).toBe('unfinished');
    expect(variables.read(hugs.id)).toBe(0);
  });

  it('records resolved inputs and outputs in the trace', async () => {
    const { run } = setup(sent);
    const result = await run(flow([send('hi {user.displayName}')]));
    expect(result.record.trace[0]).toMatchObject({
      status: 'ok',
      inputs: { text: 'hi Mia' },
      outputs: { messageId: 'sent:hi Mia' },
    });
  });
});
