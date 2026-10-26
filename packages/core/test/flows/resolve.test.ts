import { describe, expect, it, vi } from 'vitest';
import { buildCatalog, type Setting, type Variable } from '@petalbot/flows';
import { resolveSetting, type ValueCache } from '../../src/flows/resolve.ts';
import { createScope, toViewer, withViewers, type RunScope } from '../../src/flows/scope.ts';
import { VariableStore } from '../../src/flows/variable-store.ts';
import { openDatabase } from '../../src/storage/database.ts';
import { chatContract, counterContract, streamContract } from './contracts.ts';

const catalog = buildCatalog([
  { contract: chatContract, running: true },
  { contract: streamContract, running: true },
  { contract: counterContract, running: true },
]);
const source = { platform: 'twitch', connection: 'twitch:robin' };
const mia = { id: 'u1', login: 'mia', displayName: 'Mia', badges: { subscriber: true } };
const message = {
  id: 'm1',
  source,
  user: mia,
  text: '{user.login} hi',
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

const text = (template: string): Setting => ({ kind: 'text', template });
const value = (expr: string, ifMissing: 'stop' | 'empty' = 'stop'): Setting => ({
  kind: 'value',
  expr,
  ifMissing,
});

type Call = (name: string, input: unknown) => Promise<unknown>;

function scope(call: Call = vi.fn<Call>(() => Promise.resolve(null))) {
  const variables = new VariableStore(openDatabase(':memory:'));
  variables.save(hugs);
  const trigger = catalog.triggers.find((t) => t.id === 'chat.message');
  if (!trigger) throw new Error('no trigger');
  const s: RunScope = createScope({ catalog, trigger, payload: message, call, variables });
  return { scope: s, call, variables };
}
const fresh = (): ValueCache => new Map();

describe('scope', () => {
  it('turns payload users into viewers', () => {
    expect(toViewer(mia, source)).toMatchObject({
      id: 'u1',
      platform: 'twitch',
      connection: 'twitch:robin',
      badges: mia.badges,
    });
    const trigger = catalog.triggers.find((t) => t.id === 'stream.raid');
    if (!trigger) throw new Error('no trigger');
    const raid = withViewers(
      { from: { id: 'u2', login: 'ben', displayName: 'Ben' }, viewers: 3, source },
      trigger.payload,
      source,
    );
    expect(raid).toMatchObject({ from: { platform: 'twitch', connection: 'twitch:robin' } });
  });

  it('puts user, connection and the trigger under their roots', () => {
    const { scope: s } = scope();
    expect(s.roots.get('user')).toMatchObject({ id: 'u1', connection: 'twitch:robin' });
    expect(s.roots.get('connection')).toBe('twitch:robin');
    expect(s.roots.get('message')).toMatchObject({ text: '{user.login} hi' });
  });
});

describe('resolveSetting', () => {
  it('renders trigger values into text', async () => {
    const { scope: s } = scope();
    await expect(
      resolveSetting(text('Hi {user.displayName}'), undefined, s, fresh()),
    ).resolves.toEqual({
      ok: true,
      value: 'Hi Mia',
      warnings: [],
    });
  });

  it('reads a plugin value once per step', async () => {
    const call = vi.fn(() =>
      Promise.resolve<unknown>({ id: 'main', name: 'Main', value: 7, step: 1 }),
    );
    const { scope: s } = scope(call);
    const cache = fresh();
    const result = await resolveSetting(
      text("{counter.get.value counter='main'} and {counter.get.value counter='main'}"),
      undefined,
      s,
      cache,
    );
    expect(result).toMatchObject({ ok: true, value: '7 and 7' });
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('counter.get', { counter: 'main' });
  });

  it('reads it again in the next step', async () => {
    const call = vi.fn(() =>
      Promise.resolve<unknown>({ id: 'main', name: 'Main', value: 7, step: 1 }),
    );
    const { scope: s } = scope(call);
    await resolveSetting(text("{counter.get.value counter='main'}"), undefined, s, fresh());
    await resolveSetting(text("{counter.get.value counter='main'}"), undefined, s, fresh());
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('binds connection inputs to the trigger connection by default', async () => {
    const call = vi.fn(() => Promise.resolve<unknown>(true));
    const { scope: s } = scope(call);
    await expect(
      resolveSetting(value('stream.isLive'), undefined, s, fresh()),
    ).resolves.toMatchObject({ ok: true, value: true });
    expect(call).toHaveBeenCalledWith('stream.isLive', { connection: 'twitch:robin' });
  });

  it('stops on a missing chip value by default', async () => {
    const { scope: s } = scope();
    await expect(
      resolveSetting(value('message.replyTo.text'), undefined, s, fresh()),
    ).resolves.toEqual({
      ok: false,
      missing: 'message.replyTo.text',
    });
  });

  it('passes nothing for a missing chip value set to empty', async () => {
    const { scope: s } = scope();
    await expect(
      resolveSetting(value('message.replyTo.text', 'empty'), undefined, s, fresh()),
    ).resolves.toEqual({
      ok: true,
      value: undefined,
      warnings: [],
    });
  });

  it('renders a missing value in text as empty with a warning', async () => {
    const { scope: s } = scope();
    await expect(
      resolveSetting(text('[{message.replyTo.text}]'), undefined, s, fresh()),
    ).resolves.toEqual({
      ok: true,
      value: '[]',
      warnings: ['message.replyTo.text is missing'],
    });
  });

  it('renders times in the instance time zone and follows a change', async () => {
    const variables = new VariableStore(openDatabase(':memory:'));
    const at = Date.UTC(2026, 9, 25, 19, 30);
    const zoned = (timeZone: string): RunScope =>
      createScope({
        catalog,
        variables,
        call: () => Promise.resolve(null),
        roots: new Map([['stream', { since: at }]]),
        rootTypes: {
          types: new Map([
            [
              'stream',
              {
                kind: 'object',
                fields: { since: { type: { kind: 'time' }, optional: false, label: 'Since' } },
              },
            ],
          ]),
          optional: new Set(),
        },
        timeZone,
      });
    const live = text('Live since {stream.since}');
    expect(await resolveSetting(live, undefined, zoned('Europe/Berlin'), fresh())).toMatchObject({
      ok: true,
      value: 'Live since 20:30',
    });
    expect(await resolveSetting(live, undefined, zoned('UTC'), fresh())).toMatchObject({
      ok: true,
      value: 'Live since 19:30',
    });
  });

  it('fails the setting when a value fails, unless ?? catches it', async () => {
    const call = vi.fn(() => Promise.reject(new Error('Plugin counter is not running')));
    const { scope: s } = scope(call);
    await expect(
      resolveSetting(text("{counter.get.value counter='main'}"), undefined, s, fresh()),
    ).resolves.toEqual({
      ok: false,
      error: 'Plugin counter is not running',
    });
    await expect(
      resolveSetting(text("{counter.get.value counter='main' ?? 0}"), undefined, s, fresh()),
    ).resolves.toMatchObject({
      ok: true,
      value: '0',
    });
  });

  it('reads step outputs', async () => {
    const { scope: s } = scope();
    s.steps.set('inc1', { counter: { value: 3 } });
    await expect(
      resolveSetting(value('steps.#inc1.counter.value'), undefined, s, fresh()),
    ).resolves.toMatchObject({ value: 3 });
  });

  it("reads a per-viewer variable for the trigger's user", async () => {
    const { scope: s, variables } = scope();
    variables.write(hugs.id, 4, toViewer(mia, source));
    await expect(
      resolveSetting(text(`{vars.#${hugs.id}}`), undefined, s, fresh()),
    ).resolves.toMatchObject({ value: '4' });
  });

  it('sends viewer text verbatim', async () => {
    const { scope: s } = scope();
    await expect(
      resolveSetting(text('{message.text}'), undefined, s, fresh()),
    ).resolves.toMatchObject({
      value: '{user.login} hi',
    });
  });

  it('turns a connection into a target where one is expected', async () => {
    const { scope: s } = scope();
    const target = { type: { kind: 'target' }, optional: false, label: 'Target' } as const;
    await expect(resolveSetting(value('connection'), target, s, fresh())).resolves.toMatchObject({
      value: { connection: 'twitch:robin' },
    });
  });

  it('passes random numbers as numbers', async () => {
    const { scope: s } = scope();
    const field = {
      type: { kind: 'number', integer: true },
      optional: false,
      label: 'Amount',
    } as const;
    const result = await resolveSetting(value('random 1 100'), field, s, fresh());
    expect(result.ok && typeof result.value).toBe('number');
  });

  it('turns numbers into text where text is expected', async () => {
    const { scope: s } = scope();
    const field = { type: { kind: 'text' }, optional: false, label: 'Text' } as const;
    await expect(
      resolveSetting(value('message.timestamp'), field, s, fresh()),
    ).resolves.toMatchObject({ value: '5' });
  });
});
