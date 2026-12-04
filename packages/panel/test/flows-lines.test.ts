import { describe, expect, it } from 'vitest';
import type { Block, FlowContext } from '@petalbot/flows';
import type { SearchMenuGroup } from '@petalbot/ui-sdk';
import {
  blockLines,
  canReset,
  failureTags,
  firstLine,
  kindHint,
  nestedCount,
  resetSetting,
  triggerLines,
} from '../src/flows/lines.ts';
import { triggerGroups } from '../src/flows/TriggerMenu.tsx';
import { newControl } from '../src/flows/blocks.ts';
import { catalog, fixed, flow, hugs, step, subflow, text, value } from './flows-fixtures.ts';

const context: FlowContext = { catalog, flows: [subflow()], variables: [hugs] };
const keys = (lines: readonly { key: string }[]) => lines.map((line) => line.key);

describe('blockLines', () => {
  it('hides settings on their default binding and unset optional ones', () => {
    const send = step('s1', 'chat.send', { target: value('connection'), text: text('Hi') });
    const timeout = step('t1', 'chat.timeout', { viewer: value('user'), seconds: fixed(60) });
    const f = flow({ blocks: [send, timeout] });
    expect(keys(blockLines(send, f, context).shown)).toEqual(['text']);
    expect(keys(blockLines(send, f, context).hidden)).toEqual(['target']);
    // A viewer always shows; Reason is optional and unset.
    expect(keys(blockLines(timeout, f, context).shown)).toEqual(['viewer', 'seconds']);
    expect(keys(blockLines(timeout, f, context).hidden)).toEqual(['reason']);
  });

  it('shows a setting once it differs from its default', () => {
    const send = step('s1', 'chat.send', {
      target: fixed({ connection: 'twitch:robin' }),
      text: text('Hi'),
    });
    expect(keys(blockLines(send, flow({ blocks: [send] }), context).shown)).toEqual([
      'target',
      'text',
    ]);
  });

  it('shows a required setting without a value', () => {
    const send = step('s1', 'chat.send', { target: value('connection') });
    const shown = blockLines(send, flow({ blocks: [send] }), context).shown;
    expect(shown).toEqual([expect.objectContaining({ key: 'text', setting: undefined })]);
  });

  it('puts the variable first on variable steps', () => {
    const add: Block = {
      id: 'a1',
      name: 'Give a hug',
      type: 'addVariable',
      variable: hugs.id,
      viewer: value('user'),
      amount: fixed(1),
    };
    const lines = blockLines(add, flow({ blocks: [add] }), context).shown;
    expect(lines[0]).toEqual({
      kind: 'variable',
      key: 'variable',
      label: 'Variable',
      variableId: hugs.id,
    });
    expect(keys(lines)).toEqual(['variable', 'viewer', 'amount']);
  });

  it('names the subflow of Run subflow and never hides its inputs', () => {
    const run = newControl('runSubflow', context);
    const lines = blockLines(run, flow({ blocks: [run] }), context);
    expect(lines.shown[0]).toMatchObject({ kind: 'subflow', label: 'Subflow' });
    expect(lines.hidden).toEqual([]);
  });

  it('shows nothing for If and Stop', () => {
    const f = flow();
    expect(blockLines(newControl('if', context), f, context)).toEqual({ shown: [], hidden: [] });
    expect(blockLines(newControl('stop', context), f, context)).toEqual({ shown: [], hidden: [] });
  });
});

describe('failureTags', () => {
  const reply = step('r1', 'chat.reply', { text: text('Hi') });
  it('tags only what differs from Stop the flow', () => {
    expect(failureTags(reply)).toEqual([]);
    expect(failureTags({ ...reply, onFailure: { mode: 'continue' } })).toEqual([
      'continue on fail',
    ]);
    expect(failureTags({ ...reply, onFailure: { mode: 'handle', blocks: [reply] } })).toEqual([
      'on fail: 1 step',
    ]);
    expect(failureTags({ ...reply, retry: { times: 2 } })).toEqual(['retry 2x']);
  });
  it("words an If's failure as unreadable checks", () => {
    const check = newControl('if', context);
    if (check.type !== 'if') throw new Error('not an If');
    expect(failureTags({ ...check, onFailure: { mode: 'continue' } })).toEqual([
      'if unreadable: continue',
    ]);
    expect(
      failureTags({ ...check, onFailure: { mode: 'handle', blocks: [reply, reply] } }),
    ).toEqual(['if unreadable: 2 steps']);
  });
});

describe('kindHint', () => {
  it('names the kind only when the block is renamed', () => {
    const reply = step('r1', 'chat.reply');
    expect(kindHint(reply, context)).toBeUndefined();
    expect(kindHint({ ...reply, name: 'Say thanks' }, context)).toBe('Reply in chat');
    const wait = newControl('wait', context);
    expect(kindHint(wait, context)).toBeUndefined();
    expect(kindHint({ ...wait, name: 'Breathe' }, context)).toBe('Wait');
    // A new Fail with reason is named "Fail".
    expect(kindHint(newControl('fail', context), context)).toBeUndefined();
  });
});

describe('triggerLines', () => {
  it('shows set filters and hides Any', () => {
    const lines = triggerLines(
      { type: 'event', event: 'counter.changed', major: 1, filter: {} },
      context,
    );
    expect(lines.shown).toEqual([]);
    expect(keys(lines.hidden)).toEqual(['counter']);
    const set = triggerLines(
      { type: 'event', event: 'counter.changed', major: 1, filter: { counter: 'hugs' } },
      context,
    );
    expect(set.shown).toEqual([
      expect.objectContaining({ key: 'counter', label: 'Counter', value: 'hugs' }),
    ]);
  });

  it("shows a schedule's minutes and tags Only while live", () => {
    expect(
      triggerLines({ type: 'schedule', everyMinutes: 10, onlyWhileLive: true }, context),
    ).toEqual({
      shown: [
        expect.objectContaining({ key: 'everyMinutes', label: 'Every (minutes)', value: 10 }),
      ],
      hidden: [],
      tags: ['only while live'],
    });
  });
});

const must = <T>(item: T | undefined): T => {
  if (item === undefined) throw new Error('missing');
  return item;
};

describe('resetSetting', () => {
  it('unsets an optional input and rebinds a bound one', () => {
    const timeout = step('t1', 'chat.timeout', {
      viewer: value('user'),
      seconds: fixed(60),
      reason: text('spam'),
    });
    const send = step('s1', 'chat.send', {
      target: fixed({ connection: 'twitch:robin' }),
      text: text('Hi'),
    });
    const f = flow({ blocks: [timeout, send] });
    expect(resetSetting(timeout, 'reason', f, context)).toEqual({
      ...timeout,
      settings: { viewer: value('user'), seconds: fixed(60) },
    });
    expect((resetSetting(send, 'target', f, context) as typeof send).settings.target).toEqual(
      value('connection'),
    );
  });

  it('offers Reset only where the line would fold at its default', () => {
    const timeout = step('t1', 'chat.timeout', {
      viewer: value('message.replyTo.user'),
      seconds: fixed(60),
      reason: text('spam'),
    });
    const f = flow({ blocks: [timeout] });
    const line = (key: string) =>
      must(blockLines(timeout, f, context).shown.find((l) => l.key === key));
    expect(canReset(timeout, line('reason'), f, context)).toBe(true);
    // Viewers never fold; a required fixed number has no default to go back to.
    expect(canReset(timeout, line('viewer'), f, context)).toBe(false);
    expect(canReset(timeout, line('seconds'), f, context)).toBe(false);
  });
});

describe('firstLine', () => {
  it('opens the first required setting without a value', () => {
    const send = step('s1', 'chat.send', { target: value('connection') });
    expect(firstLine(send, flow({ blocks: [send] }), context)).toBe('text');
  });

  it('opens the variable of a variable step without one, and nothing when all is set', () => {
    const add = newControl('addVariable', { ...context, variables: [] });
    expect(firstLine(add, flow({ blocks: [add] }), context)).toBe('variable');
    const send = step('s1', 'chat.send', { target: value('connection'), text: text('Hi') });
    expect(firstLine(send, flow({ blocks: [send] }), context)).toBeUndefined();
  });

  it('opens an empty required text', () => {
    const send = step('s1', 'chat.send', { target: value('connection'), text: text('') });
    expect(firstLine(send, flow({ blocks: [send] }), context)).toBe('text');
  });
});

it('counts nested steps at every depth', () => {
  const reply = step('r1', 'chat.reply', { text: text('Hi') });
  const inner = { ...newControl('if', context), then: [reply, reply] } as Block;
  const outer = { ...newControl('if', context), then: [inner], else: [reply] } as Block;
  expect(nestedCount(outer)).toBe(4);
  expect(nestedCount(reply)).toBe(0);
  expect(nestedCount({ ...reply, onFailure: { mode: 'handle', blocks: [reply] } })).toBe(1);
});

it('treats numbered default names as not renamed', () => {
  const reply = step('r1', 'chat.reply');
  expect(kindHint({ ...reply, name: 'Reply in chat 2' }, context)).toBeUndefined();
  expect(kindHint({ ...reply, name: 'Reply in chat 2b' }, context)).toBe('Reply in chat');
  expect(kindHint({ ...newControl('if', context), name: 'If 3' }, context)).toBeUndefined();
});

it('leaves out event triggers the flow already has', () => {
  const ids = (groups: SearchMenuGroup[]) => groups.flatMap((g) => g.entries.map((e) => e.id));
  const all = ids(triggerGroups(catalog));
  const event = must(all.find((id) => id.startsWith('event:')));
  const left = ids(triggerGroups(catalog, new Set([event, 'schedule', 'manual'])));
  expect(left).not.toContain(event);
  // Schedules and Manually are never left out.
  expect(left.length).toBe(all.length - 1);
});
