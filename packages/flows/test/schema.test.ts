import { describe, expect, it } from 'vitest';
import { ExportFile, Flow, Variable, walkBlocks, type Block } from '../src/schema.ts';
import { HUGS_ID, SUBFLOW_ID, fixed, flow, hugs, step, text, value } from './fixtures.ts';

const everyBlock: Block[] = [
  step('s001', 'chat.send', { text: text('hi') }, { retry: { times: 2 } }),
  {
    id: 'if01',
    name: 'If',
    type: 'if',
    condition: {
      match: 'all',
      not: false,
      items: [
        { left: value('user.login'), op: 'equals', right: fixed('mia'), not: false },
        { match: 'any', not: true, items: [{ left: value('user.id'), op: 'isSet', not: false }] },
      ],
    },
    then: [{ id: 'st01', name: 'Stop', type: 'stop' }],
    else: [{ id: 'fa01', name: 'Fail', type: 'fail', reason: text('no') }],
    onFailure: {
      mode: 'handle',
      blocks: [{ id: 'w001', name: 'Wait', type: 'wait', seconds: fixed(1) }],
    },
  },
  { id: 'fe01', name: 'Each', type: 'forEach', list: value('steps.#s001.messageId'), body: [] },
  { id: 'rp01', name: 'Repeat', type: 'repeat', times: fixed(3), body: [] },
  { id: 'sv01', name: 'Set', type: 'setVariable', variable: HUGS_ID, value: fixed(1) },
  { id: 'av01', name: 'Add', type: 'addVariable', variable: HUGS_ID, amount: fixed(1) },
  { id: 'rv01', name: 'Reset', type: 'resetVariable', variable: HUGS_ID },
  {
    id: 'rs01',
    name: 'Run',
    type: 'runSubflow',
    subflow: SUBFLOW_ID,
    inputs: {},
    onFailure: { mode: 'continue' },
  },
  { id: 'so01', name: 'Output', type: 'setOutput', output: 'total', value: fixed(1) },
];

describe('Flow', () => {
  it('round-trips every block type', () => {
    const stored = flow({ blocks: everyBlock });
    expect(Flow.parse(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  });

  it('defaults ifMissing to stop', () => {
    const parsed = Flow.parse(
      flow({
        blocks: [step('s001', 'chat.send', { text: { kind: 'value', expr: 'x' } as never })],
      }),
    );
    const block = parsed.blocks[0];
    expect(block?.type === 'step' && block.settings.text).toEqual({
      kind: 'value',
      expr: 'x',
      ifMissing: 'stop',
    });
  });

  it('rejects names as block ids and other schema versions', () => {
    expect(
      Flow.safeParse(flow({ blocks: [{ id: 'Charge redeemer', name: 'x', type: 'stop' }] }))
        .success,
    ).toBe(false);
    expect(Flow.safeParse({ ...flow(), schemaVersion: 2 }).success).toBe(false);
  });

  it('needs a trigger on flows and none on subflows', () => {
    const noTrigger: Partial<Flow> = flow();
    delete noTrigger.trigger;
    expect(Flow.safeParse(noTrigger).success).toBe(false);
    expect(Flow.safeParse({ ...flow(), kind: 'subflow' }).success).toBe(false);
    expect(Flow.safeParse({ ...noTrigger, kind: 'subflow' }).success).toBe(true);
  });
});

describe('Variable', () => {
  it('needs a default of its type and a member name', () => {
    expect(Variable.safeParse(hugs).success).toBe(true);
    expect(Variable.safeParse({ ...hugs, default: 'x' }).success).toBe(false);
    expect(Variable.safeParse({ ...hugs, name: 'two words' }).success).toBe(false);
  });
});

describe('ExportFile', () => {
  it('carries flows and variables', () => {
    const file = { format: 'petalbot-flows', version: 1, flows: [flow()], variables: [hugs] };
    expect(ExportFile.parse(file)).toEqual(file);
  });
});

describe('walkBlocks', () => {
  it('visits nested blocks in reading order', () => {
    const ids: string[] = [];
    walkBlocks(everyBlock, (block) => ids.push(block.id));
    expect(ids).toEqual([
      's001',
      'if01',
      'st01',
      'fa01',
      'w001',
      'fe01',
      'rp01',
      'sv01',
      'av01',
      'rv01',
      'rs01',
      'so01',
    ]);
  });
});
