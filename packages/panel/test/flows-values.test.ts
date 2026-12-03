import { describe, expect, it } from 'vitest';
import { chatContract } from '../../../plugins/chat/src/contract.ts';
import { currencyContract } from '../../../plugins/currency/src/contract.ts';
import { counterContract } from '../../flows/test/counter-contract.ts';
import { streamContract } from '../../../plugins/stream/src/contract.ts';
import {
  buildCatalog,
  rootsOf,
  type Block,
  type Flow,
  type FlowContext,
  type FlowField,
} from '@petalbot/flows';
import {
  displayExpr,
  foldsAway,
  isFolded,
  settingType,
  shortcutFor,
  templateParts,
  textOfSetting,
  textSetting,
  triggerValueTree,
  triggersLabel,
  valueTree,
} from '../src/flows/values.ts';
import {
  breadcrumb,
  filterTree,
  typeLabel,
  type ValueGroup,
  type ValueNode,
} from '@petalbot/ui-sdk';
import { initialSetting } from '../src/flows/blocks.ts';
import { catalog, fixed, flow, hugs, raids, step, subflow, text, value } from './flows-fixtures.ts';

const context: FlowContext = { catalog, flows: [], variables: [hugs, raids] };

const find = (groups: readonly ValueGroup[], expr: string): ValueNode | undefined => {
  const walk = (nodes: readonly ValueNode[]): ValueNode | undefined => {
    for (const node of nodes) {
      if (node.expr === expr) return node;
      const inner = walk(node.children);
      if (inner) return inner;
    }
    return undefined;
  };
  for (const group of groups) {
    const found = walk(group.nodes);
    if (found) return found;
  }
  return undefined;
};

const increment = step('inc1', 'counter.increment', { counter: fixed('main') });
const reply = step('rep1', 'chat.reply', { text: text('hi') });
const greeter = flow({ blocks: [increment, reply] });

const inputOf = (call: string, key: string): FlowField => {
  const found = catalog.steps.find((s) => s.id === call)?.inputs[key];
  if (!found) throw new Error(`no ${call}.${key}`);
  return found;
};

const withCurrency = buildCatalog([
  { contract: chatContract, running: true },
  { contract: streamContract, running: true },
  { contract: currencyContract, running: true },
]);
const currencyContext: FlowContext = { catalog: withCurrency, flows: [], variables: [hugs, raids] };
const raidTrigger = withCurrency.triggers.find((t) => t.id === 'stream.raid');
const raidFlow = flow({
  triggers: [{ type: 'event', event: 'stream.raid', major: raidTrigger?.major ?? 0, filter: {} }],
});
const balanceIn = (groups: ValueGroup[]) =>
  groups
    .find((g) => g.label === 'Viewers')
    ?.nodes.find((n) => n.expr === 'currency.balance.balance');

describe('value inputs', () => {
  it("lists values whose inputs the flow can't guess", () => {
    const balance = balanceIn(valueTree(raidFlow, currencyContext, undefined));
    expect(balance?.inputs).toEqual([
      expect.objectContaining({ name: 'currency', optional: true }),
      { name: 'viewer', label: 'Viewer', type: { kind: 'viewer' }, optional: false },
    ]);
  });

  it('offers a value whose result has one field as that field, in one row', () => {
    const groups = valueTree(raidFlow, currencyContext, undefined);
    const balance = balanceIn(groups);
    expect(balance).toMatchObject({ label: 'Balance', children: [] });
    expect(balance?.inputs?.map((input) => input.name)).toEqual(['currency', 'viewer']);
    expect(breadcrumb(groups, 'currency.balance.balance')).toEqual(['Viewers', 'Balance']);
    const top = groups
      .find((g) => g.label === 'Viewers')
      ?.nodes.find((n) => n.label === 'Top list');
    expect(top?.expr).toBe('currency.top.entries');
  });

  it('offers no values flows cannot use', () => {
    const groups = valueTree(raidFlow, currencyContext, undefined);
    const all: ValueNode[] = [];
    const walk = (nodes: readonly ValueNode[]) => {
      for (const node of nodes) {
        all.push(node);
        walk(node.children);
      }
    };
    for (const group of groups) walk(group.nodes);
    expect(all.filter((node) => node.type.kind === 'unsupported')).toEqual([]);
  });

  it("starts inputs on the flow's defaults", () => {
    const balance = balanceIn(valueTree(flow(), currencyContext, undefined));
    expect(balance?.inputs?.find((input) => input.name === 'viewer')?.initial).toBe('user');
  });

  it('asks per-viewer variables for their viewer', () => {
    const groups = valueTree(raidFlow, currencyContext, undefined);
    const hugsNode = groups
      .find((g) => g.label === 'Variables')
      ?.nodes.find((n) => n.expr === `vars.#${hugs.id}`);
    expect(hugsNode?.inputs).toEqual([
      { name: 'viewer', label: 'Viewer', type: { kind: 'viewer' }, optional: false },
    ]);
    expect(hugsNode?.typeNote).toBe('per viewer');
  });

  it('never folds a viewer input', () => {
    const viewer = { type: { kind: 'viewer' }, optional: false, label: 'Viewer' } as const;
    const greeterBlock = { ...increment };
    expect(foldsAway(greeterBlock, viewer, value('user'), greeter, context)).toBe(false);
    const reasonField = { type: { kind: 'text' }, optional: true, label: 'Reason' } as const;
    expect(foldsAway(greeterBlock, reasonField, undefined, greeter, context)).toBe(true);
  });
});

describe('value tree', () => {
  it('groups the trigger, earlier steps, variables, plugin values by group, time', () => {
    const chatAndCurrency = buildCatalog([
      { contract: chatContract, running: true },
      { contract: counterContract, running: true },
      { contract: currencyContract, running: true },
    ]);
    const groups = valueTree(
      greeter,
      { catalog: chatAndCurrency, flows: [], variables: [hugs, raids] },
      'rep1',
    );
    expect(groups.map((g) => g.label)).toEqual([
      'Chat message',
      'Earlier Steps',
      'Variables',
      'Viewers',
      'Miscellaneous',
      'Time',
    ]);
    expect(groups[0]?.hint).toBe('trigger');
    expect(find(groups, 'now')?.label).toBe('Now');
  });

  it("offers the trigger's fields, its user as the shortcut", () => {
    const groups = valueTree(greeter, context, 'rep1');
    const trigger = groups[0];
    expect(trigger?.crumb).toBe('Chat message');
    // The whole payload is a leaf, offered only where a setting takes it.
    expect(find(groups, 'message')?.children).toEqual([]);
    const user = trigger?.nodes.find((n) => n.expr === 'user');
    expect(user?.shortcutFor).toBe('message.user');
    expect(user?.label).toBe('User');
    expect(user?.children.find((n) => n.expr === 'user.login')?.label).toBe('Login');
    const connection = find(groups, 'connection');
    expect(connection?.shortcutFor).toBe('message.source.connection');
    expect(find(groups, 'message.text')).toBeDefined();
  });

  it('resolves stored shortcuts and the paths they stand for', () => {
    expect(settingType(value('user'), greeter, context, 'rep1')).toEqual(
      expect.objectContaining({ kind: 'viewer' }),
    );
    expect(settingType(value('message.user.login'), greeter, context, 'rep1')).toEqual({
      kind: 'text',
    });
    expect(settingType(value('user.login'), greeter, context, 'rep1')).toEqual({ kind: 'text' });
    expect(settingType(value('message.source.connection'), greeter, context, 'rep1')).toEqual({
      kind: 'connection',
    });
  });

  it('groups plugin values in sidebar order, Miscellaneous before System', () => {
    const regrouped: FlowContext = {
      ...context,
      catalog: {
        ...catalog,
        values: catalog.values.map((v) =>
          v.id === 'stream.isLive' ? { ...v, group: 'system' as const } : v,
        ),
      },
    };
    const labels = valueTree(greeter, regrouped, undefined).map((g) => g.label);
    expect(labels.slice(labels.indexOf('Variables') + 1)).toEqual([
      'Miscellaneous',
      'System',
      'Time',
    ]);
    expect(find(valueTree(greeter, regrouped, undefined), 'stream.isLive')).toBeDefined();
  });

  it('reads picked values as breadcrumbs', () => {
    const named = flow({ blocks: [{ ...increment, name: 'Count hugs' }, reply] });
    const groups = valueTree(named, currencyContext, 'rep1');
    expect(breadcrumb(groups, 'user.displayName')).toEqual([
      'Chat message',
      'User',
      'Display name',
    ]);
    expect(breadcrumb(groups, `vars.#${hugs.id}`)).toEqual(['Variables', 'hugs']);
    expect(breadcrumb(groups, 'currency.balance.balance')).toEqual(['Viewers', 'Balance']);
    const steps = valueTree(named, context, 'rep1');
    expect(breadcrumb(steps, 'steps.#inc1.counter')?.slice(0, 1)).toEqual(['Count hugs']);
  });

  it('shows only earlier steps', () => {
    expect(valueTree(greeter, context, 'inc1').map((g) => g.label)).not.toContain('Steps');
    const groups = valueTree(greeter, context, 'rep1');
    expect(find(groups, 'steps.#inc1.counter.value')?.type).toEqual({
      kind: 'number',
      integer: true,
    });
  });

  it('marks optional values', () => {
    const replyTo = find(valueTree(greeter, context, 'rep1'), 'message.replyTo');
    expect(replyTo?.optional).toBe(true);
    if (!replyTo) return;
    expect(typeLabel(replyTo.type, replyTo.optional)).toBe('object, optional');
    expect(find([{ label: '', nodes: [replyTo] }], 'message.replyTo.user')?.optional).toBe(false);
  });

  it('offers only fitting values', () => {
    const groups = filterTree(valueTree(greeter, context, 'rep1'), { kind: 'viewer' });
    expect(find(groups, 'user')).toBeDefined();
    expect(find(groups, 'message.replyTo.user')).toBeDefined();
    expect(find(groups, 'message.text')).toBeUndefined();
    expect(find(groups, 'connection')).toBeUndefined();
    expect(groups.map((g) => g.label)).not.toContain('Variables');
  });

  it('inserts the shortcut for message.user', () => {
    expect(shortcutFor('message.user', greeter, context)).toBe('user');
    expect(shortcutFor('message.source.connection', greeter, context)).toBe('connection');
    expect(shortcutFor('message.replyTo.user', greeter, context)).toBe('message.replyTo.user');
  });

  it('labels types', () => {
    expect(typeLabel({ kind: 'number', integer: true })).toBe('whole number');
    expect(typeLabel({ kind: 'number', integer: false })).toBe('number');
    expect(typeLabel({ kind: 'list', of: { kind: 'text' } })).toBe('list of text');
    expect(typeLabel({ kind: 'target' })).toBe('channel');
    expect(typeLabel({ kind: 'yesno' })).toBe('yes/no');
    expect(typeLabel({ kind: 'text' }, true)).toBe('text, optional');
  });

  it('shows names inside arguments too', () => {
    const named: Flow = flow({ blocks: [{ ...increment, name: 'Charge redeemer' }, reply] });
    expect(displayExpr(`vars.#${hugs.id} viewer=steps.#inc1.user`, named, context)).toBe(
      'vars.hugs viewer=steps.Charge redeemer.user',
    );
  });

  it('shows choice values as their current labels', () => {
    const renamed: FlowContext = {
      ...context,
      choices: new Map([['counter.options', [{ value: 'c1', label: 'Autumn Petals' }]]]),
    };
    const shown = flow({ blocks: [reply] });
    expect(displayExpr("counter.get counter='c1'", shown, renamed)).toBe(
      "counter.get counter='Autumn Petals'",
    );
    expect(displayExpr("counter.get counter='gone'", shown, renamed)).toBe(
      "counter.get counter='gone'",
    );
  });

  it('shows step outputs by name', () => {
    const named: Flow = flow({ blocks: [{ ...increment, name: 'Charge redeemer' }, reply] });
    expect(displayExpr('steps.#inc1.counter.value', named, context)).toBe(
      'steps.Charge redeemer.counter.value',
    );
    expect(displayExpr(`vars.#${raids.id}`, named, context)).toBe('vars.raids');
    expect(displayExpr('message.user.displayName', named, context)).toBe(
      'message.user.displayName',
    );
    expect(templateParts('Now {steps.#inc1.counter.value}!', named, context)).toEqual([
      { text: 'Now ' },
      { expr: 'steps.#inc1.counter.value', shown: 'steps.Charge redeemer.counter.value' },
      { text: '!' },
    ]);
  });

  it('offers loop items inside the body', () => {
    const loop: Block = {
      id: 'each1',
      name: 'Each word',
      type: 'forEach',
      list: value('steps.#spl1.words'),
      body: [step('snd1', 'chat.send', { text: text('x') })],
    };
    const withList: Flow = flow({
      blocks: [
        {
          id: 'rep2',
          name: 'Repeat',
          type: 'repeat',
          times: fixed(2),
          body: [loop],
        },
      ],
    });
    const groups = valueTree(withList, context, 'snd1');
    const item = find(groups, 'steps.#each1.item');
    const index = find(groups, 'steps.#each1.index');
    // The list isn't one: its item has no type and isn't offered; the index is.
    expect(item).toBeUndefined();
    expect(index && typeLabel(index.type)).toBe('whole number');
    expect(find(groups, 'steps.#rep2.index')).toBeDefined();
    expect(displayExpr('steps.#each1.item', withList, context)).toBe('steps.Each word.item');
  });

  it('types loop items from the list', () => {
    const loop: Block = {
      id: 'each1',
      name: 'For each',
      type: 'forEach',
      list: fixed(['a', 'b']),
      body: [step('snd1', 'chat.send', { text: text('x') })],
    };
    const item = find(valueTree(flow({ blocks: [loop] }), context, 'snd1'), 'steps.#each1.item');
    expect(item?.type).toEqual({ kind: 'text' });
  });

  it('folds defaulted and unset optional inputs', () => {
    const target = inputOf('chat.delete', 'target');
    expect(isFolded(target, value('connection'), greeter, context)).toBe(true);
    expect(isFolded(target, fixed({ connection: 'twitch:robin' }), greeter, context)).toBe(false);
    const reason = inputOf('chat.timeout', 'reason');
    expect(isFolded(reason, undefined, greeter, context)).toBe(true);
    expect(isFolded(reason, text('spam'), greeter, context)).toBe(false);
    const seconds = inputOf('chat.timeout', 'seconds');
    expect(isFolded(seconds, undefined, greeter, context)).toBe(false);
  });

  it('names the inputs of a subflow', () => {
    const thank = subflow({ inputs: [{ name: 'amount', type: 'number' }], blocks: [reply] });
    const groups = valueTree(thank, context, 'rep1');
    expect(groups[0]?.label).toBe('Inputs');
    expect(groups[0]?.crumb).toBe('Inputs');
    expect(groups[0]?.nodes.map((n) => n.expr)).toEqual(['amount']);
  });
});

describe('several triggers', () => {
  const chat = { type: 'event', event: 'chat.message', major: 4, filter: {} } as const;
  const raid = { type: 'event', event: 'stream.raid', major: 2, filter: {} } as const;
  const both = flow({ triggers: [chat, raid] });

  it('labels a trigger list', () => {
    const triggers = [raid, chat, { type: 'manual' } as const];
    expect(triggersLabel(triggers, catalog, [])).toBe('Raid, or Chat message, or Manually');
    expect(triggersLabel(triggers, catalog, [], 2)).toBe('Raid, or Chat message +1');
    expect(triggersLabel([raid], catalog, [], 2)).toBe('Raid');
  });

  it('groups the values of two triggers', () => {
    const groups = valueTree(both, context, undefined);
    expect(groups.slice(0, 3).map((g) => [g.label, g.crumb, g.hint])).toEqual([
      ['Any Trigger', 'Trigger', undefined],
      ['Chat message', 'Chat message', 'trigger'],
      ['Raid', 'Raid', 'trigger'],
    ]);
    const any = groups[0]?.nodes ?? [];
    expect(any.map((n) => [n.expr, n.label])).toEqual([
      ['user', 'User'],
      ['connection', 'Connection'],
      ['trigger.event', 'Which trigger'],
      ['trigger.entry', 'Trigger number'],
    ]);
    const users = groups.flatMap((g) => g.nodes).filter((n) => n.expr === 'user');
    expect(users).toHaveLength(1);
    expect(groups[1]?.nodes.every((n) => n.optional)).toBe(true);
    expect(groups[2]?.nodes.every((n) => n.optional)).toBe(true);
    expect(shortcutFor('message.user', both, context)).toBe('message.user');
  });

  it("offers each trigger's whole payload where a setting takes it", () => {
    const to = inputOf('chat.reply', 'to');
    const fitting = filterTree(valueTree(both, context, undefined), to.type);
    expect(find(fitting, 'message')?.optional).toBe(true);
    const single = filterTree(valueTree(flow(), context, undefined), to.type);
    expect(find(single, 'message')).toBeTruthy();
  });

  it('offers no second user or connection beside the shared ones', () => {
    const groups = valueTree(both, context, undefined);
    expect(find(groups, 'message.user')).toBeUndefined();
    expect(find(groups, 'message.source.connection')).toBeUndefined();
  });

  it('offers which entry of the trigger list started the run', () => {
    const groups = valueTree(both, context, undefined);
    const entry = find(groups, 'trigger.entry');
    expect(entry?.type.kind).toBe('number');
    expect(settingType(value('trigger.entry'), both, context, undefined, groups)?.kind).toBe(
      'number',
    );
  });

  it("marks the fields of one trigger's values optional too", () => {
    const groups = valueTree(both, context, undefined);
    expect(find(groups, 'message.replyTo.user.login')?.optional).toBe(true);
  });

  it('offers a value two variable triggers both give once', () => {
    const twoVariables = flow({
      triggers: [
        { type: 'variable', variable: hugs.id },
        { type: 'variable', variable: raids.id },
      ],
    });
    const exprs: string[] = [];
    const walk = (nodes: readonly ValueNode[]) => {
      for (const node of nodes) {
        exprs.push(node.expr);
        walk(node.children);
      }
    };
    for (const group of valueTree(twoVariables, context, undefined)) walk(group.nodes);
    expect(exprs.filter((expr) => expr === 'change')).toHaveLength(1);
  });

  it('hides the trigger root with one trigger', () => {
    const groups = valueTree(flow(), context, undefined);
    expect(groups.map((g) => g.label)).not.toContain('Any Trigger');
    expect(find(groups, 'trigger.event')).toBeUndefined();
  });

  it("offers Only when the entry's values and variables only", () => {
    const groups = triggerValueTree(both, context, 1);
    expect(groups.map((g) => g.label)).toEqual(['Raid', 'Variables']);
    expect(groups[0]?.nodes.every((n) => !n.optional)).toBe(true);
    expect(settingType(value('connection'), both, context, undefined, groups)?.kind).toBe(
      'connection',
    );
    expect(
      settingType(value('raid.source.connection'), both, context, undefined, groups)?.kind,
    ).toBe('connection');
    expect(settingType(value('raid.from'), both, context, undefined, groups)?.kind).toBe('viewer');
    expect(find(groups, `vars.#${hugs.id}`)).toBeUndefined();
    expect(find(groups, `vars.#${raids.id}`)).toBeTruthy();
  });
});

describe('initialSetting', () => {
  const roots = rootsOf(flow(), context);
  it('starts with a value of the type', () => {
    expect(initialSetting({ kind: 'number', integer: false }, roots)).toEqual(fixed(0));
    expect(initialSetting({ kind: 'number', integer: true, min: 1 }, roots)).toEqual(fixed(1));
    expect(initialSetting({ kind: 'yesno' }, roots)).toEqual(fixed(false));
    expect(initialSetting({ kind: 'text' }, roots)).toEqual(text(''));
    expect(initialSetting({ kind: 'text', values: ['a', 'b'] }, roots)).toEqual(fixed('a'));
    expect(initialSetting({ kind: 'viewer' }, roots)).toEqual(value('user'));
    expect(
      initialSetting(
        { kind: 'viewer' },
        rootsOf(flow({ triggers: [{ type: 'manual' }] }), context),
      ),
    ).toEqual(text(''));
  });
});

describe('text settings with pills', () => {
  it('stores one pill with Stop as a value', () => {
    expect(textSetting('{user | upper}', true)).toEqual({
      kind: 'value',
      expr: 'user | upper',
      ifMissing: 'stop',
    });
  });

  it('stores everything else as a template', () => {
    expect(textSetting('{user}', false)).toEqual({ kind: 'text', template: '{user}' });
    expect(textSetting('Hi {user}', true)).toEqual({ kind: 'text', template: 'Hi {user}' });
    expect(textSetting('', true)).toEqual({ kind: 'text', template: '' });
  });

  it('loads a value setting as its pill, a template as is', () => {
    expect(textOfSetting({ kind: 'value', expr: 'user', ifMissing: 'stop' })).toEqual({
      template: '{user}',
      stop: true,
    });
    expect(textOfSetting({ kind: 'value', expr: 'user', ifMissing: 'empty' })).toEqual({
      template: '{user}',
      stop: false,
    });
    expect(textOfSetting({ kind: 'text', template: 'a {{b}}' })).toEqual({
      template: 'a {{b}}',
      stop: false,
    });
    expect(textOfSetting(undefined)).toEqual({ template: '', stop: false });
  });

  it('round-trips a stored value setting unchanged', () => {
    const stored = { kind: 'value', expr: "user.login ?? 'x'", ifMissing: 'stop' } as const;
    const { template, stop } = textOfSetting(stored);
    expect(textSetting(template, stop)).toEqual(stored);
  });
});
