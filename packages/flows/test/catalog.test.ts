import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { Result, TriggerFields, Viewer, defineContract, defineFailure } from '@petalbot/sdk';
import { chatContract } from '../../../plugins/chat/src/contract.ts';
import { counterContract } from './counter-contract.ts';
import { streamContract } from '../../../plugins/stream/src/contract.ts';
import { buildCatalog, withTriggerFields } from '../src/catalog.ts';

const catalog = buildCatalog([
  { contract: chatContract, running: true },
  { contract: streamContract, running: true },
  { contract: counterContract, running: false },
]);
const trigger = (id: string) => catalog.triggers.find((t) => t.id === id);
const step = (id: string) => catalog.steps.find((s) => s.id === id);
const value = (id: string) => catalog.values.find((v) => v.id === id);

describe('buildCatalog', () => {
  it('names plugins, by default by the capitalized id', () => {
    const named = buildCatalog([
      { contract: chatContract, running: true, name: 'Chat things' },
      { contract: counterContract, running: true },
    ]);
    expect(named.plugins.map((plugin) => [plugin.id, plugin.name])).toEqual([
      ['chat', 'Chat things'],
      ['counter', 'Counter'],
    ]);
  });

  it('offers flow-marked events as triggers under their member name', () => {
    expect(trigger('stream.raid')).toMatchObject({
      plugin: 'stream',
      member: 'raid',
      major: 2,
      label: 'Raid',
      root: 'raid',
      hasUser: false,
      hasConnection: true,
    });
    const payload = trigger('stream.raid')?.payload;
    expect(payload?.kind === 'object' && payload.fields.from?.type.kind).toBe('viewer');
    expect(trigger('chat.message')).toMatchObject({ hasUser: true, major: 4 });
    expect(trigger('chat.connectionsChanged')).toBeUndefined();
  });

  it('lists filter fields with their types', () => {
    expect(trigger('counter.changed')?.filter).toEqual({
      counter: {
        type: { kind: 'text', choice: 'counter.options' },
        optional: false,
        label: 'Counter',
      },
    });
  });

  it('offers mutations as steps with success outputs and failures', () => {
    const increment = step('counter.increment');
    expect(increment?.outputs.counter?.type.kind).toBe('object');
    expect(increment?.outputs.ok).toBeUndefined();
    expect(increment?.failures).toEqual([{ code: 'counter-not-found', reason: 'not-found' }]);
    expect(increment?.retryable).toBe(false);
    expect(step('chat.send')?.timeoutMs).toBe(15_000);
    expect(step('chat.timeout')?.inputs.viewer?.type.kind).toBe('viewer');
  });

  it('reads stream times and the show triggers', () => {
    const online = trigger('stream.online')?.payload;
    expect(online?.kind === 'object' ? online.fields.since?.type : undefined).toEqual({
      kind: 'time',
    });
    expect(trigger('stream.showStarted')?.label).toBe('Show started');
    expect(trigger('stream.showEnded')?.label).toBe('Show ended');
  });

  it('leaves unmarked members out', () => {
    expect(step('chat.broadcast')).toBeUndefined();
    expect(step('counter.create')).toBeUndefined();
  });

  it('offers queries as values', () => {
    expect(value('stream.isLive')).toMatchObject({
      output: { kind: 'yesno' },
      mayBeMissing: false,
    });
    expect(value('counter.get')).toMatchObject({ mayBeMissing: true });
  });

  it('lists the plugins with their versions', () => {
    expect(catalog.plugins).toEqual([
      { id: 'chat', name: 'Chat', version: '4.3.1', running: true },
      { id: 'stream', name: 'Stream', version: '2.2.1', running: true },
      { id: 'counter', name: 'Counter', version: '4.2.3', running: false },
    ]);
  });

  it('is JSON-safe', () => {
    expect(JSON.parse(JSON.stringify(catalog))).toEqual(catalog);
  });
});

describe('flow marks', () => {
  const notFound = defineFailure({
    code: 'thing-not-found',
    reason: 'not-found',
    details: z.object({}),
  });
  const marked = buildCatalog([
    {
      contract: defineContract({
        id: 'marks',
        version: '1.0.0',
        events: {
          said: { schema: z.object({ text: z.string() }), flow: { label: 'Said', group: 'chat' } },
        },
        rpc: {
          post: {
            input: z.object({ text: z.string() }),
            output: Result(z.object({ messageId: z.string() }), []),
            flow: { label: 'Post', summary: 'text' },
          },
          postId: {
            input: z.object({ text: z.string() }),
            output: Result(z.object({ messageId: z.string() }), []),
            flow: { label: 'Post id', summary: 'messageId' },
          },
          typo: {
            input: z.object({ text: z.string() }),
            output: Result(z.object({ messageId: z.string() }), []),
            flow: { label: 'Typo', summary: 'nope' },
          },
          find: {
            kind: 'query',
            input: z.object({ name: z.string() }),
            output: Result(Viewer, [notFound]),
            flow: { label: 'Find viewer', step: true, group: 'viewers' },
          },
          count: {
            kind: 'query',
            output: z.number(),
            flow: { label: 'Count', group: 'viewers' },
          },
        },
      }),
      running: true,
    },
  ]);
  const markedStep = (id: string) => marked.steps.find((s) => s.id === id);

  it('puts a block in its declared group, else misc', () => {
    expect(marked.triggers.find((t) => t.id === 'marks.said')?.group).toBe('chat');
    expect(markedStep('marks.post')?.group).toBe('misc');
    expect(marked.values.find((v) => v.id === 'marks.count')?.group).toBe('viewers');
  });

  it('keeps a summary only when it names an input or output', () => {
    expect(markedStep('marks.post')?.summary).toBe('text');
    expect(markedStep('marks.postId')?.summary).toBe('messageId');
    expect(markedStep('marks.typo')).not.toHaveProperty('summary');
  });

  it('lists a query marked as a step under steps', () => {
    const find = markedStep('marks.find');
    expect(find).toMatchObject({ query: true, retryable: false, group: 'viewers' });
    expect(find?.outputs.viewer?.type.kind).toBe('viewer');
    expect(find?.failures.map((f) => f.code)).toContain('thing-not-found');
    expect(marked.values.find((v) => v.id === 'marks.find')).toBeUndefined();
  });

  it('keeps unmarked queries as values', () => {
    expect(marked.values.find((v) => v.id === 'marks.count')).toBeDefined();
    expect(markedStep('marks.count')).toBeUndefined();
  });
});

describe('trigger fields', () => {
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
  const base = buildCatalog([{ contract: xContract, running: true }]);

  it('adds typed fields per filter value', () => {
    expect(base.triggers[0]?.fieldsFrom).toEqual({
      by: 'item',
      at: 'args',
      rpc: 'x.argTypes',
      refreshOn: 'x.changed',
    });
    const typed = withTriggerFields(base, 'x.used', {
      c1: { user: { label: 'User', optional: false, type: { kind: 'viewer' } } },
    });
    expect(typed.triggers[0]?.fields).toEqual({
      by: 'item',
      at: 'args',
      values: { c1: { user: { label: 'User', optional: false, type: { kind: 'viewer' } } } },
    });
    expect(base.triggers[0]?.fields).toBeUndefined();
  });

  it("ignores fields that don't parse", () => {
    const typed = withTriggerFields(base, 'x.used', {
      c1: { user: { label: 'User', optional: false, type: { kind: 'nope' } } },
    });
    expect(typed.triggers[0]?.fields).toBeUndefined();
    expect(withTriggerFields(base, 'x.unknown', {})).toBe(base);
  });
});
