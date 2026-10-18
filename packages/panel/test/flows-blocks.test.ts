import { describe, expect, it } from 'vitest';
import { normalizeFlow, type Block, type FlowContext } from '@petalbot/flows';
import {
  depthOf,
  enclosingLoops,
  findBlock,
  insertBlock,
  moveBlock,
  newBlockId,
  newControl,
  newStep,
  removeBlock,
  stepsBefore,
  updateBlock,
} from '../src/flows/blocks.ts';
import { catalog, flow, fixed, hugs, raids, step, subflow, text } from './flows-fixtures.ts';

const context: FlowContext = { catalog, flows: [subflow()], variables: [hugs, raids] };

const ifBlock = (id: string, then: Block[] = [], otherwise: Block[] = []): Block => ({
  id,
  name: 'If',
  type: 'if',
  condition: { match: 'all', not: false, items: [] },
  then,
  else: otherwise,
  onFailure: { mode: 'stop' },
});
const repeat = (id: string, body: Block[]): Block => ({
  id,
  name: 'Repeat',
  type: 'repeat',
  times: fixed(2),
  body,
});
const send = (id: string) => step(id, 'chat.send', { text: text(id) });

const ids = (blocks: readonly Block[]) => blocks.map((b) => b.id);

describe('block edits', () => {
  it('makes block ids the schema accepts', () => {
    const id = newBlockId();
    expect(id).toMatch(/^[a-z0-9]{8}$/);
    expect(newBlockId()).not.toBe(id);
  });

  it('inserts into each lane', () => {
    let blocks: Block[] = [ifBlock('if01')];
    blocks = insertBlock(blocks, { lane: 'root' }, send('s001'));
    blocks = insertBlock(blocks, { lane: 'root' }, send('s000'), 0);
    blocks = insertBlock(blocks, { parentId: 'if01', lane: 'then' }, send('s002'));
    blocks = insertBlock(blocks, { parentId: 'if01', lane: 'else' }, send('s003'));
    blocks = insertBlock(blocks, { parentId: 'if01', lane: 'failure' }, send('s004'));
    expect(ids(blocks)).toEqual(['s000', 'if01', 's001']);
    const made = findBlock(blocks, 'if01') as Extract<Block, { type: 'if' }>;
    expect(ids(made.then)).toEqual(['s002']);
    expect(ids(made.else)).toEqual(['s003']);
    expect(made.onFailure).toMatchObject({ mode: 'handle', blocks: [{ id: 's004' }] });
    const looped = insertBlock(
      [repeat('rp01', [])],
      { parentId: 'rp01', lane: 'body' },
      send('s5'),
    );
    expect(ids((findBlock(looped, 'rp01') as Extract<Block, { type: 'repeat' }>).body)).toEqual([
      's5',
    ]);
  });

  it('removes nested blocks', () => {
    const blocks = [ifBlock('if01', [send('s001'), send('s002')]), send('s003')];
    const removed = removeBlock(blocks, 's002');
    expect(findBlock(removed, 's002')).toBeUndefined();
    expect(findBlock(removed, 's001')).toBeDefined();
    expect(ids(removeBlock(blocks, 'if01'))).toEqual(['s003']);
    expect(findBlock(removeBlock(blocks, 'if01'), 's001')).toBeUndefined();
  });

  it('moves within a lane only', () => {
    const blocks = [send('s001'), ifBlock('if01', [send('s002'), send('s003')])];
    expect(ids(moveBlock(blocks, 's001', 1))).toEqual(['if01', 's001']);
    expect(ids(moveBlock(blocks, 's001', -1))).toEqual(['s001', 'if01']);
    const inner = moveBlock(blocks, 's003', -1);
    expect(ids((findBlock(inner, 'if01') as Extract<Block, { type: 'if' }>).then)).toEqual([
      's003',
      's002',
    ]);
    expect(moveBlock(blocks, 's003', 1)).toEqual(blocks);
  });

  it('updates a nested block', () => {
    const blocks = [ifBlock('if01', [send('s001')])];
    const renamed = updateBlock(blocks, 's001', (b) => ({ ...b, name: 'Hello' }));
    expect(findBlock(renamed, 's001')?.name).toBe('Hello');
  });

  it('stepsBefore skips blocks inside earlier Ifs', () => {
    const blocks = [send('s001'), ifBlock('if01', [send('s002')]), send('s003')];
    expect(ids(stepsBefore(blocks, 's003'))).toEqual(['s001', 'if01']);
    expect(ids(stepsBefore(blocks, 's002'))).toEqual(['s001']);
  });

  it('lists enclosing loops', () => {
    const blocks = [repeat('rp01', [ifBlock('if01', [send('s001')])])];
    expect(ids(enclosingLoops(blocks, 's001'))).toEqual(['rp01']);
    expect(enclosingLoops(blocks, 'rp01')).toEqual([]);
    expect(depthOf(blocks, 's001')).toBe(2);
    expect(depthOf(blocks, 'rp01')).toBe(0);
  });

  it('new steps get default bindings after normalizeFlow', () => {
    const reply = catalog.steps.find((s) => s.id === 'chat.reply');
    if (!reply) throw new Error('no chat.reply');
    const block = newStep(reply);
    expect(block).toMatchObject({
      name: 'Reply in chat',
      call: { plugin: 'chat', member: 'reply', major: 4 },
      settings: { text: { kind: 'text', template: '' } },
      onFailure: { mode: 'stop' },
    });
    const { flow: normalized } = normalizeFlow(flow({ blocks: [block] }), context);
    expect((normalized.blocks[0] as Extract<Block, { type: 'step' }>).settings.to).toEqual({
      kind: 'value',
      expr: 'message',
      ifMissing: 'stop',
    });
  });

  it('makes control blocks the schema accepts', () => {
    for (const type of [
      'if',
      'forEach',
      'repeat',
      'wait',
      'stop',
      'fail',
      'runSubflow',
      'setVariable',
      'addVariable',
      'resetVariable',
    ] as const) {
      const block = newControl(type, context);
      expect(block.type).toBe(type);
      const { problems } = normalizeFlow(flow({ blocks: [block] }), context);
      expect([type, problems.filter((p) => p.severity === 'error')]).toEqual([type, []]);
    }
    expect(newControl('setVariable', context)).toMatchObject({ variable: hugs.id });
  });
});
