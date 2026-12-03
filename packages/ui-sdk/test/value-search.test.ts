import type { FlowType } from '@petalbot/flows';
import { describe, expect, it } from 'vitest';
import {
  breadcrumb,
  matchesQuery,
  moveHighlight,
  searchValues,
  visibleRows,
} from '../src/values/search.ts';
import type { ValueGroup, ValueNode } from '../src/values/values.ts';

const text: FlowType = { kind: 'text' };
const number: FlowType = { kind: 'number', integer: false };
const object: FlowType = { kind: 'object', fields: {} };

const node = (
  expr: string,
  extra: Partial<ValueNode> = {},
  children: readonly ValueNode[] = [],
): ValueNode => ({
  expr,
  key: expr.split('.').at(-1) ?? expr,
  type: text,
  optional: false,
  children,
  ...extra,
});

const message: ValueGroup = {
  label: 'Chat message',
  crumb: 'Chat message',
  hint: 'trigger',
  nodes: [
    node('message.text', { label: 'Text', description: 'What the viewer wrote' }),
    node('message.replyTo', { label: 'Reply to', type: object }, [
      node('message.replyTo.user', { label: 'User', type: object }, [
        node('message.replyTo.user.displayName', { label: 'Display name' }),
        node('message.replyTo.user.count', { label: 'Count', type: number }),
      ]),
    ]),
  ],
};

const steps: ValueGroup = {
  label: 'Earlier Steps',
  nodes: [
    node('steps.#a', { label: 'Find the hugged', type: object }, [
      node('steps.#a.viewer', { label: 'Viewer' }),
    ]),
  ],
};

const bare: ValueGroup = {
  label: 'Slots',
  nodes: [node('name'), node('amount', { type: number })],
};

describe('matchesQuery', () => {
  it('needs every word somewhere', () => {
    expect(matchesQuery('disp user', ['User Display name'])).toBe(true);
  });

  it('ignores case', () => {
    expect(matchesQuery('DISPLAY', ['display name'])).toBe(true);
  });

  it('matches an empty query', () => {
    expect(matchesQuery('   ', ['anything'])).toBe(true);
  });

  it('fails when a word is in no text', () => {
    expect(matchesQuery('user balance', ['User', 'Display name'])).toBe(false);
  });

  it('skips undefined texts', () => {
    expect(matchesQuery('name', [undefined, 'Display name'])).toBe(true);
    expect(matchesQuery('undefined', [undefined])).toBe(false);
  });
});

describe('searchValues', () => {
  const exprs = (query: string, groups: readonly ValueGroup[] = [message, steps]) =>
    searchValues(groups, text, query).map((placed) => placed.node.expr);

  it('finds a nested node by its label', () => {
    expect(exprs('display')).toEqual(['message.replyTo.user.displayName']);
  });

  it('finds by description', () => {
    expect(exprs('wrote')).toEqual(['message.text']);
  });

  it('finds by group label', () => {
    expect(exprs('earlier')).toEqual(['steps.#a.viewer']);
  });

  it('leaves out nodes that do not fit', () => {
    expect(searchValues([message], number, 'display')).toEqual([]);
    expect(searchValues([message], number, 'count').map((placed) => placed.node.expr)).toEqual([
      'message.replyTo.user.count',
    ]);
  });

  it('keeps the parent labels as the trail', () => {
    const [found] = searchValues([message], text, 'display');
    expect(found?.trail).toEqual(['Reply to', 'User', 'Display name']);
  });

  it('falls back to the key without labels', () => {
    const [found] = searchValues([bare], text, 'name');
    expect(found?.trail).toEqual(['name']);
  });
});

describe('breadcrumb', () => {
  it('starts with the group crumb', () => {
    expect(breadcrumb([message, steps], 'message.replyTo.user.displayName')).toEqual([
      'Chat message',
      'Reply to',
      'User',
      'Display name',
    ]);
  });

  it('starts with the trail without a crumb', () => {
    expect(breadcrumb([message, steps], 'steps.#a.viewer')).toEqual(['Find the hugged', 'Viewer']);
  });

  it('is undefined for an unknown expression', () => {
    expect(breadcrumb([message, steps], 'vars.#x')).toBeUndefined();
  });
});

describe('visibleRows', () => {
  const summary = (rows: ReturnType<typeof visibleRows>) =>
    rows.map((row) =>
      row.kind === 'heading'
        ? `# ${row.group.label}`
        : `${String(row.depth)} ${row.placed.node.expr}`,
    );

  it('shows the heading then the top nodes', () => {
    expect(summary(visibleRows([message], text, '', new Set()))).toEqual([
      '# Chat message',
      '0 message.text',
      '0 message.replyTo',
    ]);
  });

  it('shows the children of an expanded node one level deeper', () => {
    expect(summary(visibleRows([message], text, '', new Set(['0:message.replyTo'])))).toEqual([
      '# Chat message',
      '0 message.text',
      '0 message.replyTo',
      '1 message.replyTo.user',
    ]);
  });

  it('hides the children of a collapsed node', () => {
    const rows = visibleRows([message], text, '', new Set(['0:message.replyTo.user']));
    expect(summary(rows)).not.toContain('2 message.replyTo.user.displayName');
  });

  it('marks a parent that only leads to fitting values as not fitting', () => {
    const rows = visibleRows([message], text, '', new Set());
    const parent = rows.find((row) => row.id === '0:message.replyTo');
    expect(parent).toMatchObject({ kind: 'value', fits: false, expandable: true, expanded: false });
  });

  it('lists matching values flat while searching', () => {
    expect(summary(visibleRows([message, steps], text, 'e', new Set()))).toEqual(
      searchValues([message, steps], text, 'e').map((placed) => `0 ${placed.node.expr}`),
    );
    expect(
      visibleRows([message, steps], text, 'e', new Set()).every((row) => row.kind === 'value'),
    ).toBe(true);
  });
});

describe('visibleRows ids', () => {
  const twice = (label: string): ValueGroup => ({
    label,
    nodes: [node('change', {}, [node('change.value')])],
  });
  const valueIds = (rows: ReturnType<typeof visibleRows>) =>
    rows.flatMap((row) => (row.kind === 'value' ? [row.id] : []));

  it('gives the same value in two groups its own row ids', () => {
    const ids = valueIds(visibleRows([twice('A'), twice('B')], text, '', new Set()));
    expect(new Set(ids).size).toBe(ids.length);
    const found = valueIds(visibleRows([twice('A'), twice('B')], text, 'change', new Set()));
    expect(new Set(found).size).toBe(found.length);
  });

  it('opens only the row whose id is expanded', () => {
    const [first] = valueIds(visibleRows([twice('A'), twice('B')], text, '', new Set()));
    const rows = visibleRows([twice('A'), twice('B')], text, '', new Set([first ?? '']));
    expect(valueIds(rows)).toHaveLength(3);
  });
});

describe('moveHighlight', () => {
  it('moves by delta and stops at the ends', () => {
    expect(moveHighlight(['a', 'b', 'c'], 'a', 1)).toBe('b');
    expect(moveHighlight(['a', 'b', 'c'], 'c', 1)).toBe('c');
    expect(moveHighlight(['a', 'b', 'c'], 'a', -1)).toBe('a');
  });

  it('starts on the first id when the current one is gone', () => {
    expect(moveHighlight(['a', 'b'], 'x', 1)).toBe('a');
    expect(moveHighlight(['a', 'b'], undefined, 1)).toBe('a');
    expect(moveHighlight([], 'a', 1)).toBeUndefined();
  });
});
