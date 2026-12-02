import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Block, Flow, Setting, Trigger, Variable } from '@petalbot/flows';
import { z } from 'zod';
import {
  TriggerFields,
  ValidationError,
  defineContract,
  definePlugin,
  type AnyPluginDefinition,
  type RpcMeta,
} from '@petalbot/sdk';
import { FlowEngine, FlowRunError } from '../../src/flows/engine.ts';
import { FlowStore } from '../../src/flows/flow-store.ts';
import { RunStore } from '../../src/flows/run-store.ts';
import { VariableStore } from '../../src/flows/variable-store.ts';
import { Kernel } from '../../src/kernel.ts';
import { PluginManager } from '../../src/plugin-manager.ts';
import { openDatabase } from '../../src/storage/database.ts';
import { createTestServer, type TestServer } from '../server/helpers.ts';
import { createStorage } from '../../src/storage/storage.ts';
import { createMemoryLogger, writeBuild, type LogEntry } from '../helpers.ts';
import { chatContract, counterContract, streamContract } from './contracts.ts';

const source = { platform: 'twitch', connection: 'twitch:robin' };
const mia = { id: 'u1', login: 'mia', displayName: 'Mia' };
const fixed = (value: unknown): Setting => ({ kind: 'fixed', value });
const text = (template: string): Setting => ({ kind: 'text', template });

let ids = 0;
const id = () => `01J${String((ids += 1)).padStart(23, '0')}`;
const block = () => `b${String((ids += 1)).padStart(4, '0')}`;

const send = (t: string): Block => ({
  id: block(),
  name: 'Send chat message',
  type: 'step',
  call: { plugin: 'chat', member: 'send', major: 4 },
  settings: { target: fixed({ connection: 'twitch:robin' }), text: text(t) },
  onFailure: { mode: 'stop' },
});
const increment = (counter = 'main'): Block => ({
  id: block(),
  name: 'Increment counter',
  type: 'step',
  call: { plugin: 'counter', member: 'increment', major: 4 },
  settings: { counter: fixed(counter) },
  onFailure: { mode: 'stop' },
});
const wait = (seconds: number): Block => ({
  id: block(),
  name: 'Wait',
  type: 'wait',
  seconds: fixed(seconds),
});

function flow(trigger: Trigger, blocks: Block[], extra: Partial<Flow> = {}): Flow {
  return {
    schemaVersion: 2,
    id: id(),
    kind: 'flow',
    name: 'Test flow',
    triggers: [trigger],
    inputs: [],
    outputs: [],
    oneAtATime: false,
    blocks,
    ...extra,
  };
}
const onChat = (blocks: Block[], extra: Partial<Flow> = {}) =>
  flow({ type: 'event', event: 'chat.message', major: 4, filter: {} }, blocks, extra);

async function writeManifest(
  root: string,
  pluginId: string,
  version: string,
  dependencies: Record<string, string> = {},
) {
  const dir = join(root, pluginId);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: pluginId,
      version,
      petalbot: { id: pluginId, apiVersion: 3, dependencies },
    }),
  );
  await writeBuild(dir);
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.useRealTimers();
});

interface Gate {
  readonly sleeps: number[];
  release(): void;
}

async function setup(options: { manualSleep?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'petalbot-flows-'));
  await writeManifest(root, 'chat', '4.0.0');
  await writeManifest(root, 'stream', '2.1.0');
  await writeManifest(root, 'counter', '4.2.0');
  const sent: { text: string; meta: Pick<RpcMeta, 'caller' | 'actor' | 'via'> }[] = [];
  const counters = new Map<string, number>([['main', 0]]);
  let live = false;
  /** A connection reports live, but no show runs (yet): only `stream.status` says so. */
  let statusOnly = false;
  interface Emitter {
    emit(name: string, payload: unknown): void;
  }
  const ctxs: { chat?: Emitter; stream?: Emitter; counter?: Emitter } = {};
  const definitions: Record<string, AnyPluginDefinition> = {
    chat: definePlugin(chatContract, {
      setup: (ctx) => {
        ctxs.chat = ctx;
        return {
          rpc: {
            send: ({ text: t }, { caller, actor, via }) => {
              sent.push({ text: t, meta: { caller, actor, ...(via ? { via } : {}) } });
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
        };
      },
    }),
    stream: definePlugin(streamContract, {
      setup: (ctx) => {
        ctxs.stream = ctx;
        return {
          rpc: {
            status: () => ({ 'twitch:robin': { live: live || statusOnly } }),
            isLive: () => live,
            show: () => (live ? { id: 's1', startedAt: 1, live: ['twitch:robin'] } : null),
          },
        };
      },
    }),
    counter: definePlugin(counterContract, {
      setup: (ctx) => {
        ctxs.counter = ctx;
        const counter = (name: string) => ({
          id: name,
          name,
          value: counters.get(name) ?? 0,
          step: 1,
        });
        return {
          rpc: {
            options: () => [],
            get: ({ counter: name }) => (counters.has(name) ? counter(name) : null),
            increment: ({ counter: name }, { actor }) => {
              if (!counters.has(name)) {
                return {
                  ok: false as const,
                  reason: 'not-found' as const,
                  error: { code: 'counter-not-found' as const, counterId: name },
                };
              }
              counters.set(name, (counters.get(name) ?? 0) + 1);
              ctx.emit('counter.changed', {
                counter: name,
                value: counters.get(name) ?? 0,
                by: actor.kind,
              });
              return { ok: true as const, counter: counter(name) };
            },
          },
        };
      },
    }),
  };
  const sqlite = openDatabase(':memory:');
  const entries: LogEntry[] = [];
  const logger = createMemoryLogger(entries);
  const kernel = new Kernel({ logger, storage: createStorage(sqlite, randomBytes(32)) });
  const manager = new PluginManager({
    kernel,
    sqlite,
    roots: [root],
    logger,
    startNewPlugins: true,
    load: (plugin) => {
      const definition = definitions[plugin.id];
      return definition
        ? Promise.resolve(definition)
        : Promise.reject(new Error(`no ${plugin.id}`));
    },
  });
  await manager.start();
  const flows = new FlowStore(sqlite);
  const variables = new VariableStore(sqlite);
  const runs = new RunStore(sqlite);
  const gate: Gate & { waiting: (() => void)[] } = {
    sleeps: [],
    waiting: [],
    release() {
      for (const resolve of this.waiting.splice(0)) resolve();
    },
  };
  const engine = new FlowEngine({
    kernel,
    manager,
    flows,
    variables,
    runs,
    logger,
    ...(options.manualSleep === true
      ? {
          sleep: (ms: number) => {
            gate.sleeps.push(ms);
            return new Promise<void>((resolve) => gate.waiting.push(resolve));
          },
        }
      : {}),
  });
  cleanups.push(async () => {
    gate.release();
    await engine.stop();
    await manager.stopAll();
    await rm(root, { recursive: true, force: true });
  });
  const add = (stored: Flow, enabled = true) => {
    flows.save(stored);
    if (enabled) flows.setEnabled(stored.id, true, null);
    return stored;
  };
  const chatMessage = (t: string, extra: object = {}) => {
    ctxs.chat?.emit('chat.message', {
      id: `c${t}`,
      source,
      user: mia,
      text: t,
      timestamp: 1,
      fromBot: false,
      ...extra,
    });
  };
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) {
      await kernel.idle();
      await engine.idle();
    }
  };
  return {
    sqlite,
    engine,
    kernel,
    manager,
    flows,
    variables,
    runs,
    definitions,
    root,
    sent,
    counters,
    ctxs,
    entries,
    gate,
    add,
    chatMessage,
    settle,
    setLive: (next: boolean) => {
      live = next;
    },
    setStatusOnly: (next: boolean) => {
      statusOnly = next;
    },
  };
}

describe('FlowEngine', () => {
  it('starts a run for a matching event and not for other filter values', async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(
      flow({ type: 'event', event: 'counter.changed', major: 4, filter: { counter: 'main' } }, [
        send('changed {changed.value}'),
      ]),
    );
    t.counters.set('other', 0);
    await t.kernel.callAsCore(
      'counter.increment',
      { counter: 'other' },
      {
        actor: { kind: 'plugin', pluginId: 'x' },
        via: { kind: 'flow', flowId: 'x', name: 'x', runId: 'x' },
      },
    );
    await t.kernel.callAsCore(
      'counter.increment',
      { counter: 'main' },
      {
        actor: { kind: 'plugin', pluginId: 'x' },
        via: { kind: 'flow', flowId: 'x', name: 'x', runId: 'x' },
      },
    );
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['changed 1']);
    expect(t.runs.list(stored.id, { limit: 5 })).toMatchObject([{ status: 'done' }]);
  });

  it('starts with an unreadable flow row and runs the others', async () => {
    const t = await setup();
    t.sqlite
      .prepare(
        "INSERT INTO petalbot_flows (id, kind, name, enabled, attention, definition, updated_at) VALUES ('01JEEEEEEEEEEEEEEEEEEEEEEE', 'flow', 'Bad', 1, NULL, '{\"nope', 7)",
      )
      .run();
    await t.engine.start();
    const stored = t.add(
      flow({ type: 'event', event: 'counter.changed', major: 4, filter: { counter: 'main' } }, [
        send('changed {changed.value}'),
      ]),
    );
    await t.kernel.callAsCore(
      'counter.increment',
      { counter: 'main' },
      {
        actor: { kind: 'plugin', pluginId: 'x' },
        via: { kind: 'flow', flowId: 'x', name: 'x', runId: 'x' },
      },
    );
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['changed 1']);
    expect(t.runs.list(stored.id, { limit: 5 })).toMatchObject([{ status: 'done' }]);
  });

  it('starts one run for an event that passes two entries', async () => {
    const t = await setup();
    await t.engine.start();
    const chat = { type: 'event', event: 'chat.message', major: 4, filter: {} } as const;
    const stored = t.add(flow(chat, [send('hi')], { triggers: [chat, chat] }));
    t.chatMessage('hello');
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['hi']);
    const [run] = t.runs.list(stored.id, { limit: 5 });
    expect(t.runs.get(run?.id ?? '')?.record).toMatchObject({
      trigger: { trigger: { event: 'chat.message', entry: 1 } },
    });
  });

  it('starts from the second entry', async () => {
    const t = await setup();
    await t.engine.start();
    const raid = { type: 'event', event: 'stream.raid', major: 2, filter: {} } as const;
    const chat = { type: 'event', event: 'chat.message', major: 4, filter: {} } as const;
    const stored = t.add(
      flow(raid, [send('{trigger.event} {trigger.entry}')], { triggers: [raid, chat] }),
    );
    t.chatMessage('hello');
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['chat.message 2']);
    expect(t.runs.list(stored.id, { limit: 5 })).toHaveLength(1);
  });

  it('arms one timer per schedule entry', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const t = await setup();
    await t.engine.start();
    const every = (minutes: number) =>
      ({ type: 'schedule', everyMinutes: minutes, onlyWhileLive: false }) as const;
    t.add(flow(every(1), [send('tick {trigger.entry}')], { triggers: [every(1), every(2)] }));
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await t.settle();
    expect(t.sent.map((s) => s.text).sort()).toEqual(['tick 1', 'tick 1', 'tick 2']);
  });

  it('a schedule entry stops at a step that needs user', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const t = await setup();
    await t.engine.start();
    const hugs: Variable = {
      id: '01JCCCCCCCCCCCCCCCCCCCCCCC',
      name: 'hugs',
      scope: 'viewer',
      type: 'number',
      default: 0,
      resetOnLive: false,
    };
    t.variables.save(hugs);
    const chat = { type: 'event', event: 'chat.message', major: 4, filter: {} } as const;
    const schedule = { type: 'schedule', everyMinutes: 1, onlyWhileLive: false } as const;
    const add: Block = {
      id: block(),
      name: 'Add',
      type: 'addVariable',
      variable: hugs.id,
      viewer: { kind: 'value', expr: 'user', ifMissing: 'stop' },
      amount: fixed(1),
    };
    const stored = t.add(flow(chat, [add], { triggers: [chat, schedule] }));
    await vi.advanceTimersByTimeAsync(60_000);
    await t.settle();
    const [run] = t.runs.list(stored.id, { limit: 5 });
    expect(run?.summary).toBe('Stopped at Add: user is missing');
    expect(run?.status).toBe('unfinished');
    expect(JSON.stringify(t.runs.get(run?.id ?? '')?.record)).toContain('user is missing');
    expect(t.variables.values(hugs.id, { limit: 10, offset: 0 })).toEqual([]);
  });

  it('skips events that fail Only when', async () => {
    const t = await setup();
    await t.engine.start();
    const onlyWhen = {
      match: 'all',
      not: false,
      items: [
        {
          left: { kind: 'value', expr: 'message.text', ifMissing: 'stop' },
          op: 'contains',
          right: { kind: 'text', template: '!hi' },
          not: false,
        },
      ],
    } as const;
    const counter = {
      type: 'event',
      event: 'counter.changed',
      major: 4,
      filter: { counter: 'main' },
      onlyWhen: {
        match: 'all',
        not: false,
        items: [
          {
            left: { kind: 'value', expr: 'changed.value', ifMissing: 'stop' },
            op: 'atLeast',
            right: fixed(100),
            not: false,
          },
        ],
      },
    } as const;
    const chat = { type: 'event', event: 'chat.message', major: 4, filter: {}, onlyWhen } as const;
    const stored = t.add(flow(chat, [send('hello')], { triggers: [chat, counter] }));
    t.chatMessage('just talking');
    t.chatMessage('!hi there');
    t.ctxs.counter?.emit('counter.changed', { counter: 'other', value: 1, by: 'test' });
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['hello']);
    expect(t.runs.list(stored.id, { limit: 5 })).toHaveLength(1);
    expect(t.engine.skippedToday(stored.id)).toBe(1);
  });

  it("skips with one warning when a check can't be read", async () => {
    const t = await setup();
    await t.engine.start();
    const ghost = '01JZZZZZZZZZZZZZZZZZZZZZZZ';
    const chat = {
      type: 'event',
      event: 'chat.message',
      major: 4,
      filter: {},
      onlyWhen: {
        match: 'all',
        not: false,
        items: [
          {
            left: { kind: 'value', expr: `vars.#${ghost}`, ifMissing: 'stop' },
            op: 'isSet',
            not: false,
          },
        ],
      },
    } as const;
    const stored = t.add(flow(chat, [send('hello')]));
    t.chatMessage('one');
    t.chatMessage('two');
    await t.settle();
    expect(t.sent).toEqual([]);
    expect(t.runs.list(stored.id, { limit: 5 })).toEqual([]);
    expect(
      t.entries.filter((e) => e.message === 'Flow trigger check could not be read'),
    ).toHaveLength(1);
  });

  it('runs every flow on one trigger', async () => {
    const t = await setup();
    await t.engine.start();
    t.add(onChat([send('one')]));
    t.add(onChat([send('two')]));
    t.chatMessage('hi');
    await t.settle();
    expect(t.sent.map((s) => s.text).sort()).toEqual(['one', 'two']);
  });

  it('calls as the core with the viewer as actor and the flow as via', async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(onChat([send('hi {user.displayName}')]));
    t.chatMessage('hello');
    await t.settle();
    const [run] = t.runs.list(stored.id, { limit: 1 });
    expect(t.sent[0]).toEqual({
      text: 'hi Mia',
      meta: {
        caller: 'core',
        actor: {
          kind: 'viewer',
          viewer: { ...mia, platform: 'twitch', connection: 'twitch:robin' },
        },
        via: { kind: 'flow', flowId: stored.id, name: 'Test flow', runId: run?.id },
      },
    });
    expect(run).toMatchObject({ actor: 'Mia', status: 'done' });
  });

  it('stops a self-triggering flow at the depth limit', async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(
      flow({ type: 'event', event: 'counter.changed', major: 4, filter: {} }, [increment()]),
    );
    t.ctxs.counter?.emit('counter.changed', { counter: 'main', value: 0, by: 'test' });
    await t.settle();
    expect(t.runs.list(stored.id, { limit: 100 })).toHaveLength(16);
    expect(
      t.entries.some((e) =>
        e.message.startsWith('Flow run not started: the trigger is at the causation depth limit'),
      ),
    ).toBe(true);
  });

  it('drops the 11th concurrent run', async () => {
    const t = await setup({ manualSleep: true });
    await t.engine.start();
    const stored = t.add(onChat([wait(1)]));
    for (let n = 0; n < 11; n += 1) t.chatMessage(String(n));
    await t.kernel.idle();
    await vi.waitFor(() => {
      expect(t.gate.sleeps).toHaveLength(10);
    });
    expect(
      t.entries.filter((e) => e.message === 'Dropped flow run: too many at once'),
    ).toHaveLength(1);
    t.gate.release();
    await t.settle();
    expect(t.runs.list(stored.id, { limit: 50 })).toHaveLength(10);
  });

  it('runs one at a time and drops beyond a queue of 50', async () => {
    const t = await setup({ manualSleep: true });
    await t.engine.start();
    const stored = t.add(onChat([wait(1)], { oneAtATime: true }));
    for (let n = 0; n < 52; n += 1) t.chatMessage(String(n));
    await t.kernel.idle();
    await vi.waitFor(() => {
      expect(t.gate.sleeps).toHaveLength(1);
    });
    expect(
      t.entries.filter((e) => e.message === 'Dropped flow run: the queue is full'),
    ).toHaveLength(1);
    for (let n = 0; n < 51; n += 1) {
      await vi.waitFor(() => {
        expect(t.gate.sleeps).toHaveLength(n + 1);
      });
      t.gate.release();
    }
    await t.settle();
    expect(t.runs.list(stored.id, { limit: 100 })).toHaveLength(51);
  });

  it('runs a schedule every N minutes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const t = await setup();
    await t.engine.start();
    t.add(flow({ type: 'schedule', everyMinutes: 5, onlyWhileLive: false }, [send('tick')]));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['tick', 'tick']);
  });

  it('skips a live-only schedule while offline', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const t = await setup();
    await t.engine.start();
    t.add(flow({ type: 'schedule', everyMinutes: 5, onlyWhileLive: true }, [send('tick')]));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await t.settle();
    expect(t.sent).toEqual([]);
    t.setLive(true);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['tick']);
  });

  const raids: Variable = {
    id: '01JDDDDDDDDDDDDDDDDDDDDDDD',
    name: 'raids',
    scope: 'global',
    type: 'number',
    default: 0,
    resetOnLive: true,
  };

  it('starts runs when a variable changes', async () => {
    const t = await setup();
    await t.engine.start();
    t.variables.save(raids);
    t.add(
      flow({ type: 'variable', variable: raids.id }, [
        send('now {change.value}, was {change.previous}'),
      ]),
    );
    t.variables.add(raids.id, 2);
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['now 2, was 0']);
  });

  it('resets variables once per show', async () => {
    const t = await setup();
    await t.engine.start();
    t.variables.save(raids);
    t.variables.write(raids.id, 7);
    t.ctxs.stream?.emit('stream.online', { source });
    await t.settle();
    expect(t.variables.read(raids.id)).toBe(7);
    t.ctxs.stream?.emit('stream.showStarted', { id: 's1', startedAt: 1 });
    await t.settle();
    expect(t.variables.read(raids.id)).toBe(0);
  });

  it('runs "only while live" schedules during a show only', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const t = await setup();
    await t.engine.start();
    t.add(flow({ type: 'schedule', everyMinutes: 5, onlyWhileLive: true }, [send('tick')]));
    t.setStatusOnly(true);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await t.settle();
    expect(t.sent).toEqual([]);
  });

  it('marks running runs interrupted on start', async () => {
    const t = await setup();
    t.runs.start({
      id: '01JZZZZZZZZZZZZZZZZZZZZZZZ',
      flowId: 'f',
      startedAt: 1,
      test: false,
      actor: 'x',
    });
    await t.engine.start();
    expect(t.runs.get('01JZZZZZZZZZZZZZZZZZZZZZZZ')).toMatchObject({
      status: 'unfinished',
      summary: 'Interrupted by restart',
    });
  });

  it('switches off flows whose blocks no longer fit', async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(onChat([increment()]));
    await writeManifest(t.root, 'counter', '5.0.0');
    t.definitions.counter = definePlugin(defineContract({ ...counterContract, version: '5.0.0' }), {
      setup: () => ({
        rpc: {
          options: () => [],
          get: () => null,
          increment: () => ({
            ok: true as const,
            counter: { id: 'main', name: 'main', value: 0, step: 1 },
          }),
        },
      }),
    });
    await t.manager.rescan();
    await t.manager.reload('counter');
    await vi.waitFor(() => {
      expect(t.flows.get(stored.id)).toMatchObject({
        enabled: false,
        attention: 'Increment counter: plugin counter changed its major version (4 -> 5)',
      });
    });
  });

  it('switches off flows whose plugin is gone', async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(onChat([increment()]));
    await t.manager.disable('counter');
    await rm(join(t.root, 'counter'), { recursive: true });
    await t.manager.rescan();
    await vi.waitFor(() => {
      expect(t.flows.get(stored.id)).toMatchObject({
        enabled: false,
        attention: 'Increment counter: plugin counter is gone',
      });
    });
  });

  it('keeps flows of a stopped plugin on; their step errors', async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(onChat([increment()]));
    await t.manager.disable('counter');
    await t.engine.refresh();
    expect(t.flows.get(stored.id)?.enabled).toBe(true);
    t.chatMessage('hi');
    await t.settle();
    expect(t.runs.list(stored.id, { limit: 1 })).toMatchObject([
      { status: 'error', summary: 'Error at Increment counter: Plugin counter is not running' },
    ]);
  });

  it('test runs validate values, apply the filter and are marked test', async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(
      flow({ type: 'event', event: 'counter.changed', major: 4, filter: { counter: 'main' } }, [
        send('{changed.counter} {changed.value}'),
      ]),
      false,
    );
    const panelUser = { kind: 'user', user: { id: 'o', name: 'Owner', role: 'owner' } } as const;
    expect(() => t.engine.testRun(stored, { entry: 0, values: { value: 'x' } }, panelUser)).toThrow(
      ValidationError,
    );
    t.engine.testRun(
      stored,
      { entry: 0, values: { counter: 'other', value: 3, by: 'me' } },
      panelUser,
    );
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['main 3']);
    expect(t.runs.list(stored.id, { limit: 1 })).toMatchObject([{ test: true, actor: 'Owner' }]);
  });

  it('runs by hand only flows started manually', async () => {
    const t = await setup();
    await t.engine.start();
    const panelUser = { kind: 'user', user: { id: 'o', name: 'Owner', role: 'owner' } } as const;
    const chat = t.add(onChat([send('x')]));
    expect(() => t.engine.runManually(chat.id, panelUser)).toThrow(FlowRunError);
    const manual = t.add(flow({ type: 'manual' }, [send('by hand')]));
    const { runId } = t.engine.runManually(manual.id, panelUser);
    await t.settle();
    expect(t.runs.get(runId)).toMatchObject({ status: 'done', actor: 'Owner' });
    expect(t.sent.map((s) => s.text)).toEqual(['by hand']);
  });

  it('prunes after each run', async () => {
    const t = await setup();
    const prune = vi.spyOn(t.runs, 'prune');
    await t.engine.start();
    t.add(onChat([send('x')]));
    t.chatMessage('hi');
    await t.settle();
    expect(prune).toHaveBeenCalledWith({ perFlow: 200, maxAgeMs: 30 * 24 * 60 * 60 * 1000 });
  });

  it("never starts runs for the bot's own chat messages", async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(onChat([send('echo')]));
    t.chatMessage('hello', { fromBot: true });
    await t.settle();
    expect(t.runs.list(stored.id, { limit: 5 })).toEqual([]);
  });

  it('keeps other schedules running when a flow is saved', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const t = await setup();
    await t.engine.start();
    t.add(flow({ type: 'schedule', everyMinutes: 5, onlyWhileLive: false }, [send('tick')]));
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    t.add(onChat([send('other')]));
    await vi.advanceTimersByTimeAsync(60_000);
    await t.settle();
    expect(t.sent.map((s) => s.text)).toEqual(['tick']);
  });

  it('ends a run as an error when finishing it throws', async () => {
    const t = await setup();
    await t.engine.start();
    const stored = t.add(onChat([send('x')]));
    vi.spyOn(t.runs, 'finish').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    t.chatMessage('hi');
    await t.settle();
    expect(t.runs.list(stored.id, { limit: 1 })).toMatchObject([
      { status: 'error', summary: 'Error: disk full' },
    ]);
  });

  it('logs dropped queued triggers on shutdown; the waiting run is interrupted at the next start', async () => {
    const t = await setup({ manualSleep: true });
    await t.engine.start();
    const stored = t.add(onChat([wait(1)], { oneAtATime: true }));
    for (let n = 0; n < 3; n += 1) t.chatMessage(String(n));
    await t.kernel.idle();
    await vi.waitFor(() => {
      expect(t.gate.sleeps).toHaveLength(1);
    });
    await t.engine.stop();
    expect(
      t.entries.some(
        (e) => e.message === 'Dropped queued flow runs on shutdown' && e.data.runs === 2,
      ),
    ).toBe(true);
    expect(t.runs.list(stored.id, { limit: 5 })).toMatchObject([
      { status: 'unfinished', summary: 'Interrupted by restart' },
    ]);
  });

  it('tells run listeners about start and finish', async () => {
    const t = await setup();
    await t.engine.start();
    const seen: string[] = [];
    t.engine.onRun((run) => seen.push(run.status));
    t.add(onChat([send('x')]));
    t.chatMessage('hi');
    await t.settle();
    expect(seen).toEqual(['running', 'done']);
  });
  it('announces variable writes, at most once a second', async () => {
    const t = await setup();
    await t.engine.start();
    t.variables.save(raids);
    let changes = 0;
    t.engine.onChange(() => {
      changes += 1;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    for (let n = 0; n < 5; n += 1) t.variables.add(raids.id, 1);
    expect(changes).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(changes).toBe(2);
    vi.advanceTimersByTime(5000);
    expect(changes).toBe(2);
  });
  it('announces skipped events, at most once a second', async () => {
    const t = await setup();
    await t.engine.start();
    const chat = {
      type: 'event',
      event: 'chat.message',
      major: 4,
      filter: {},
      onlyWhen: {
        match: 'all',
        not: false,
        items: [
          {
            left: { kind: 'value', expr: 'message.text', ifMissing: 'stop' },
            op: 'contains',
            right: { kind: 'text', template: '!hi' },
            not: false,
          },
        ],
      },
    } as const;
    t.add(flow(chat, [send('hello')]));
    let changes = 0;
    t.engine.onChange(() => {
      changes += 1;
    });
    t.chatMessage('one');
    t.chatMessage('two');
    await t.settle();
    expect(changes).toBe(1);
  });

  it('keeps announcing variable writes after the plugins change', async () => {
    const t = await setup();
    let pluginChanged = (): void => undefined;
    vi.spyOn(t.manager, 'onChange').mockImplementation((listener) => {
      pluginChanged = () => {
        listener(t.manager.list()[0] as never);
      };
      return () => undefined;
    });
    await t.engine.start();
    t.variables.save(raids);
    let changes = 0;
    t.engine.onChange(() => {
      changes += 1;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    t.variables.add(raids.id, 1);
    expect(changes).toBe(1);
    // A plugin change schedules a refresh while the variable window is open.
    pluginChanged();
    vi.advanceTimersByTime(5000);
    await t.engine.idle();
    const before = changes;
    t.variables.add(raids.id, 1);
    expect(changes).toBe(before + 1);
  });
});

describe('typed trigger fields', () => {
  const xContract = defineContract({
    id: 'x',
    version: '1.0.0',
    events: {
      used: {
        schema: z.object({ item: z.string(), args: z.record(z.string(), z.unknown()) }),
        flow: {
          label: 'Used',
          filter: ['item'],
          fields: { by: 'item', at: 'args', rpc: 'x.argTypes', refreshOn: 'x.changed' },
        },
      },
      changed: { schema: z.object({}) },
    },
    rpc: { argTypes: { kind: 'query', output: TriggerFields } },
  });
  let answer: () => unknown = () => ({
    c1: { user: { label: 'User', optional: false, type: { kind: 'viewer' } } },
  });
  let xCtx: { emit(name: string, payload: unknown): void } | undefined;
  const x = definePlugin(xContract, {
    setup: (ctx) => {
      xCtx = ctx;
      return { rpc: { argTypes: () => answer() as TriggerFields } };
    },
  });
  const typed = (server: TestServer) =>
    server.services.flows.engine.catalog().triggers.find((t) => t.id === 'x.used')?.fields;

  it('reads trigger fields from the plugin', async () => {
    const server = await createTestServer({ definitions: { x }, startNewPlugins: true });
    await server.services.flows.engine.refresh();
    expect(typed(server)?.values.c1?.user?.type).toEqual({ kind: 'viewer' });
    await server.close();
  });

  it('re-reads them on refreshOn', async () => {
    const server = await createTestServer({ definitions: { x }, startNewPlugins: true });
    await server.services.flows.engine.start();
    await server.services.flows.engine.refresh();
    answer = () => ({ c2: {} });
    xCtx?.emit('x.changed', {});
    await vi.waitFor(() => {
      expect(Object.keys(typed(server)?.values ?? {})).toEqual(['c2']);
    });
    await server.close();
  });

  it('keeps the trigger when the fields query fails', async () => {
    answer = () => {
      throw new Error('broken');
    };
    const server = await createTestServer({ definitions: { x }, startNewPlugins: true });
    await server.services.flows.engine.refresh();
    const trigger = server.services.flows.engine.catalog().triggers.find((t) => t.id === 'x.used');
    expect(trigger).toBeDefined();
    expect(trigger?.fields).toBeUndefined();
    await server.close();
  });

  it('applies a late re-read to the current catalog', async () => {
    const yContract = defineContract({
      id: 'y',
      version: '1.0.0',
      events: { ping: { schema: z.object({}), flow: { label: 'Ping' } } },
    });
    const y = definePlugin(yContract, { setup: () => ({}) });
    let release: (value: unknown) => void = () => undefined;
    answer = () => ({ c1: {} });
    const server = await createTestServer({ definitions: { x, y }, startNewPlugins: true });
    const engine = server.services.flows.engine;
    await engine.start();
    await engine.refresh();
    answer = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    xCtx?.emit('x.changed', {});
    await vi.waitFor(() => {
      expect(release).not.toBe(undefined);
    });
    answer = () => ({ c3: {} });
    await server.services.manager.disable('y');
    await engine.refresh();
    const yRunning = () => engine.catalog().plugins.find((p) => p.id === 'y')?.running;
    expect(yRunning()).toBe(false);
    release({ c2: {} });
    await vi.waitFor(() => {
      expect(Object.keys(typed(server)?.values ?? {})).toEqual(['c2']);
    });
    expect(yRunning()).toBe(false);
    await server.close();
  });
});
