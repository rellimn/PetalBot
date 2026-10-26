import { describe, expect, it } from 'vitest';
import { chatContract } from '../../../plugins/chat/src/contract.ts';
import { counterContract } from '../../../plugins/counter/src/contract.ts';
import { streamContract } from '../../../plugins/stream/src/contract.ts';
import { buildCatalog } from '../src/catalog.ts';

const catalog = buildCatalog([
  { contract: chatContract, running: true },
  { contract: streamContract, running: true },
  { contract: counterContract, running: false },
]);
const trigger = (id: string) => catalog.triggers.find((t) => t.id === id);
const step = (id: string) => catalog.steps.find((s) => s.id === id);
const value = (id: string) => catalog.values.find((v) => v.id === id);

describe('buildCatalog', () => {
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
      { id: 'chat', version: '4.1.0', running: true },
      { id: 'stream', version: '2.2.0', running: true },
      { id: 'counter', version: '4.2.2', running: false },
    ]);
  });

  it('is JSON-safe', () => {
    expect(JSON.parse(JSON.stringify(catalog))).toEqual(catalog);
  });
});
