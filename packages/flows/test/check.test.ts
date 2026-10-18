import { describe, expect, it } from 'vitest';
import { normalizeFlow, type FlowContext } from '../src/check.ts';
import { referencesOf, rewriteReferences } from '../src/references.ts';
import type { Block, Flow } from '../src/schema.ts';
import {
  HUGS_ID,
  SUBFLOW_ID,
  catalog,
  fixed,
  flow,
  hugs,
  raids,
  step,
  text,
  value,
} from './fixtures.ts';

const context: FlowContext = { catalog, flows: [], variables: [hugs, raids] };

function check(stored: Flow, ctx: FlowContext = context) {
  return normalizeFlow(stored, ctx);
}
const errors = (stored: Flow, ctx?: FlowContext) =>
  check(stored, ctx).problems.filter((p) => p.severity === 'error');
const settingsOf = (block: Block | undefined) =>
  block?.type === 'step' ? block.settings : undefined;

const increment = (id = 'inc1', name = 'Charge redeemer') =>
  ({ ...step(id, 'counter.increment', { counter: fixed('main') }), name }) as Block;

describe('normalizeFlow', () => {
  it('accepts a well-formed flow', () => {
    expect(
      errors(
        flow({ blocks: [step('snd1', 'chat.send', { text: text('Hi {user.displayName}') })] }),
      ),
    ).toEqual([]);
  });

  it('resolves step names to ids', () => {
    const result = check(
      flow({
        blocks: [
          increment(),
          step('snd1', 'chat.send', { text: text('Now {steps.Charge redeemer.counter.value}') }),
        ],
      }),
    );
    expect(result.problems).toEqual([]);
    expect(settingsOf(result.flow.blocks[1])?.text).toEqual(
      text('Now {steps.#inc1.counter.value}'),
    );
  });

  it('resolves variable names to ids', () => {
    const result = check(
      flow({ blocks: [step('snd1', 'chat.send', { text: text('{vars.raids}') })] }),
    );
    expect(settingsOf(result.flow.blocks[0])?.text).toEqual(text(`{vars.#${raidsId()}}`));
  });

  it('reports an unknown step name', () => {
    expect(
      errors(flow({ blocks: [step('snd1', 'chat.send', { text: text('{steps.Nope.x}') })] })),
    ).toMatchObject([{ blockId: 'snd1', field: 'text', message: 'Unknown step "Nope"' }]);
  });

  it("lets checks use a viewer's extra fields", () => {
    const moderator: Block = {
      id: 'if01',
      name: 'If',
      type: 'if',
      condition: {
        match: 'any',
        not: false,
        items: [
          { left: value('user.badges.moderator'), op: 'isTrue', not: false },
          { left: value('message.user.badges.vip'), op: 'isTrue', not: false },
        ],
      },
      then: [],
      else: [],
      onFailure: { mode: 'stop' },
    };
    expect(check(flow({ blocks: [moderator] })).problems).toEqual([]);
  });

  it('fills viewer inputs with the trigger user', () => {
    const result = check(flow({ blocks: [step('to01', 'chat.timeout', { seconds: fixed(60) })] }));
    expect(result.problems).toEqual([]);
    expect(settingsOf(result.flow.blocks[0])?.viewer).toEqual(value('user'));
  });

  it('fills targets with the trigger connection and reply targets with the message', () => {
    const result = check(
      flow({
        blocks: [
          step('snd1', 'chat.send', { text: text('hi') }),
          step('rep1', 'chat.reply', { text: text('hi') }),
        ],
      }),
    );
    expect(result.problems).toEqual([]);
    expect(settingsOf(result.flow.blocks[0])?.target).toEqual(value('connection'));
    expect(settingsOf(result.flow.blocks[1])?.to).toEqual(value('message'));
  });

  it('has no default where the trigger has no user', () => {
    const stored = flow({
      trigger: { type: 'event', event: 'stream.online', major: 2, filter: {} },
      blocks: [step('to01', 'chat.timeout', { seconds: fixed(60) })],
    });
    expect(errors(stored)).toMatchObject([
      { blockId: 'to01', field: 'viewer', message: 'Viewer needs a value' },
    ]);
  });

  it('reports type mismatches but lets numbers into text', () => {
    const stored = flow({
      blocks: [step('to01', 'chat.timeout', { seconds: value('message.text') })],
    });
    expect(errors(stored)).toMatchObject([
      { field: 'seconds', message: 'Expected a number, got text' },
    ]);
    expect(
      errors(flow({ blocks: [step('snd1', 'chat.send', { text: value('message.timestamp') })] })),
    ).toEqual([]);
  });

  it('checks fixed values against the field', () => {
    expect(
      errors(flow({ blocks: [step('to01', 'chat.timeout', { seconds: fixed(0) })] })),
    ).toMatchObject([{ field: 'seconds', message: 'Must be at least 1' }]);
    expect(
      errors(flow({ blocks: [step('to01', 'chat.timeout', { seconds: fixed('x') })] })),
    ).toMatchObject([{ field: 'seconds', message: 'Expected a number' }]);
  });

  it('allows retry only on retryable steps', () => {
    const stored = flow({
      blocks: [step('snd1', 'chat.send', { text: text('hi') }, { retry: { times: 2 } })],
    });
    expect(errors(stored)).toMatchObject([
      { blockId: 'snd1', message: 'Send chat message can not be retried' },
    ]);
  });

  it('gives duplicate step names a number', () => {
    const result = check(
      flow({
        blocks: [increment('inc1', 'Add'), increment('inc2', 'Add'), increment('inc3', 'Add')],
      }),
    );
    expect(result.flow.blocks.map((block) => block.name)).toEqual(['Add', 'Add 2', 'Add 3']);
  });

  it('reports a loop item used outside its loop', () => {
    const stored = flow({
      blocks: [
        { id: 'rp01', name: 'Three times', type: 'repeat', times: fixed(3), body: [] },
        step('snd1', 'chat.send', { text: text('{steps.#rp01.index}') }),
      ],
    });
    expect(errors(stored)).toMatchObject([
      { blockId: 'snd1', message: 'Three times is not available here' },
    ]);
  });

  it('lets a loop body use its item and index', () => {
    const stored = flow({
      blocks: [
        {
          id: 'rp01',
          name: 'Three times',
          type: 'repeat',
          times: fixed(3),
          body: [step('snd1', 'chat.send', { text: text('Round {steps.#rp01.index}') })],
        },
      ],
    });
    expect(errors(stored)).toEqual([]);
  });

  it('reports steps that only ran in another lane', () => {
    const stored = flow({
      blocks: [
        {
          id: 'if01',
          name: 'If',
          type: 'if',
          condition: {
            match: 'all',
            not: false,
            items: [{ left: value('user.id'), op: 'isSet', not: false }],
          },
          then: [increment()],
          else: [],
          onFailure: { mode: 'stop' },
        },
        step('snd1', 'chat.send', { text: text('{steps.#inc1.counter.value}') }),
      ],
    });
    expect(errors(stored)).toMatchObject([
      { blockId: 'snd1', message: 'Charge redeemer is not available here' },
    ]);
  });

  it('reports a major mismatch and unknown blocks', () => {
    const old = {
      ...step('inc1', 'counter.increment', { counter: fixed('main') }),
      call: { plugin: 'counter', member: 'increment', major: 3 },
    } as Block;
    expect(errors(flow({ blocks: [old] }))).toMatchObject([
      { blockId: 'inc1', message: 'Increment counter was built for counter 3.x; it is 4.x now' },
    ]);
    expect(errors(flow({ blocks: [step('x001', 'counter.nope')] }))).toMatchObject([
      { blockId: 'x001', message: 'counter.nope is not offered to flows' },
    ]);
  });

  it('checks the trigger and its filter', () => {
    expect(
      errors(flow({ trigger: { type: 'event', event: 'chat.nope', major: 4, filter: {} } })),
    ).toMatchObject([{ message: 'Trigger chat.nope is not offered to flows' }]);
    expect(
      errors(
        flow({
          trigger: { type: 'event', event: 'counter.changed', major: 4, filter: { value: 1 } },
        }),
      ),
    ).toMatchObject([{ field: 'value', message: 'Counter changed can not be filtered by value' }]);
  });

  it('reports an invalid regex', () => {
    const stored = flow({
      blocks: [
        {
          id: 'if01',
          name: 'If',
          type: 'if',
          condition: {
            match: 'all',
            not: false,
            items: [{ left: value('message.text'), op: 'matches', right: fixed('(('), not: false }],
          },
          then: [],
          else: [],
          onFailure: { mode: 'stop' },
        },
      ],
    });
    expect(errors(stored)[0]?.message).toMatch(/^Invalid pattern/);
  });

  it('only takes typed-in patterns', () => {
    const stored = flow({
      blocks: [
        {
          id: 'if01',
          name: 'If',
          type: 'if',
          condition: {
            match: 'all',
            not: false,
            items: [
              {
                left: value('message.text'),
                op: 'matches',
                right: value('message.text'),
                not: false,
              },
            ],
          },
          then: [],
          else: [],
          onFailure: { mode: 'stop' },
        },
      ],
    });
    expect(errors(stored)).toMatchObject([
      { message: 'Type the pattern in; it can not come from a value' },
    ]);
  });

  it('reports operators that do not fit the type', () => {
    const stored = flow({
      blocks: [
        {
          id: 'if01',
          name: 'If',
          type: 'if',
          condition: {
            match: 'all',
            not: false,
            items: [{ left: value('message.text'), op: 'atLeast', right: fixed(1), not: false }],
          },
          then: [],
          else: [],
          onFailure: { mode: 'stop' },
        },
      ],
    });
    expect(errors(stored)).toMatchObject([{ message: '"is at least" does not apply to text' }]);
  });

  it('checks variable steps', () => {
    const stored = flow({
      trigger: { type: 'event', event: 'stream.online', major: 2, filter: {} },
      blocks: [
        { id: 'av01', name: 'Add', type: 'addVariable', variable: HUGS_ID, amount: fixed(1) },
      ],
    });
    // hugs is per viewer and stream.online has no user.
    expect(errors(stored)).toMatchObject([
      { blockId: 'av01', field: 'viewer', message: 'Viewer needs a value' },
    ]);
  });

  it('checks subflow calls against the subflow inputs', () => {
    const subflow: Flow = {
      ...flow({
        id: SUBFLOW_ID,
        kind: 'subflow',
        name: 'Thank',
        inputs: [{ name: 'amount', type: 'number' }],
        outputs: [{ name: 'total', type: 'number' }],
      }),
    };
    delete (subflow as { trigger?: unknown }).trigger;
    const call = (inputs: Record<string, ReturnType<typeof fixed>>): Flow =>
      flow({
        blocks: [
          {
            id: 'rs01',
            name: 'Thank',
            type: 'runSubflow',
            subflow: SUBFLOW_ID,
            inputs,
            onFailure: { mode: 'stop' },
          },
          step('snd1', 'chat.send', { text: text('{steps.#rs01.total}') }),
        ],
      });
    const ctx = { ...context, flows: [subflow] };
    expect(errors(call({ amount: fixed(5) }), ctx)).toEqual([]);
    expect(errors(call({}), ctx)).toMatchObject([
      { blockId: 'rs01', field: 'amount', message: 'Amount needs a value' },
    ]);
    expect(errors(call({ amount: fixed(5) }), context)[0]).toMatchObject({
      blockId: 'rs01',
      message: 'The subflow does not exist',
    });
  });

  it('allows setOutput only in subflows', () => {
    expect(
      errors(
        flow({
          blocks: [{ id: 'so01', name: 'Out', type: 'setOutput', output: 'x', value: fixed(1) }],
        }),
      ),
    ).toMatchObject([{ blockId: 'so01', message: 'Only subflows have outputs' }]);
  });

  it('reports template syntax errors', () => {
    expect(
      errors(flow({ blocks: [step('snd1', 'chat.send', { text: text('Hi {user') })] })),
    ).toMatchObject([{ blockId: 'snd1', field: 'text', message: 'Unclosed {' }]);
  });
});

function raidsId(): string {
  return raids.id;
}

describe('references', () => {
  const stored = flow({
    trigger: { type: 'event', event: 'stream.raid', major: 2, filter: {} },
    blocks: [
      step('inc1', 'counter.increment', { counter: fixed('main') }),
      {
        id: 'av01',
        name: 'Add',
        type: 'addVariable',
        variable: HUGS_ID,
        viewer: value('raid.from'),
        amount: fixed(1),
      },
    ],
  });

  it('lists what a flow refers to', () => {
    expect(referencesOf(stored, catalog).map((ref) => ref.key)).toEqual([
      'trigger:stream.raid',
      'block:counter.increment',
      'choice:counter.options:main',
      `variable:${HUGS_ID}`,
    ]);
  });

  it('rewrites references by key', () => {
    const rewritten = rewriteReferences(
      stored,
      { 'choice:counter.options:main': 'other' },
      catalog,
    );
    expect(settingsOf(rewritten.blocks[0])?.counter).toEqual(fixed('other'));
  });
});
