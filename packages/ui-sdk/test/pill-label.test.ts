import { describe, expect, it } from 'vitest';
import { findNode, type ValueGroup } from '../src/values/values.ts';
import {
  baseExpr,
  pillLabel,
  pillPlainText,
  typeExample,
  valueSample,
} from '../src/values/pill-label.ts';

const groups: ValueGroup[] = [
  {
    label: 'Command',
    crumb: 'Command',
    nodes: [
      {
        expr: 'user',
        key: 'user',
        label: 'User',
        type: { kind: 'viewer' },
        optional: false,
        children: [
          {
            expr: 'user.displayName',
            key: 'displayName',
            label: 'Display name',
            type: { kind: 'text' },
            optional: false,
            children: [],
          },
        ],
      },
    ],
  },
  {
    label: 'Viewers',
    crumb: 'Viewers',
    nodes: [
      {
        expr: 'viewers.balance',
        key: 'balance',
        label: 'Balance',
        type: { kind: 'number', integer: true },
        optional: false,
        children: [],
        inputs: [
          {
            name: 'viewer',
            label: 'Viewer',
            type: { kind: 'viewer' },
            optional: false,
            initial: 'user',
          },
          {
            name: 'currency',
            label: 'Currency',
            type: { kind: 'text', choice: 'currencies' },
            optional: true,
          },
        ],
      },
    ],
  },
];

describe('pillLabel', () => {
  it('names a value by its breadcrumb', () => {
    expect(pillLabel('user.displayName', groups)).toEqual({
      crumbs: ['Command', 'User', 'Display name'],
      formats: undefined,
      known: true,
      valid: true,
    });
  });

  it('ignores arguments, fallback and formats when looking it up, and names the formats', () => {
    const label = pillLabel(
      "viewers.balance viewer=user ?? 0 | count 'hug' 'hugs' | upper",
      groups,
    );
    expect(label.crumbs).toEqual(['Viewers', 'Balance']);
    expect(label.formats).toBe('as hugs, uppercase');
  });

  it('tells a word-only format apart from one with the number', () => {
    expect(pillLabel("viewers.balance | plural 'hug' 'hugs'", groups).formats).toBe('as word hugs');
  });

  it('names the inputs that differ from their start', () => {
    expect(pillLabel('viewers.balance', groups).inputs).toBeUndefined();
    expect(pillLabel('viewers.balance viewer=user', groups).inputs).toBeUndefined();
    const choice = (_input: unknown, value: string) => (value === 'c2' ? 'Dewdrops' : undefined);
    expect(
      pillLabel("viewers.balance viewer=user.displayName currency='c2'", groups, undefined, choice)
        .inputs,
    ).toBe('of Command > User > Display name, Dewdrops');
    expect(pillLabel("viewers.balance currency='gone'", groups).inputs).toBe('of gone');
  });

  it('names functions', () => {
    expect(pillLabel('random 1 10', groups).crumbs).toEqual(['Random number 1-10']);
    expect(pillLabel("pick 'a' 'b' 'c'", groups).crumbs).toEqual(['Pick one of 3']);
    expect(pillLabel('now | date', groups)).toMatchObject({
      crumbs: ['Now'],
      formats: 'as date',
      known: true,
    });
  });

  it('marks values the groups do not offer, shown through display', () => {
    expect(pillLabel('steps.#a.x', groups, (e) => e.replace('#a', 'Find'))).toMatchObject({
      crumbs: ['steps.Find.x'],
      known: false,
      valid: true,
    });
  });

  it('marks text that does not parse', () => {
    expect(pillLabel('a |', groups)).toMatchObject({ crumbs: ['a |'], known: false, valid: false });
  });
});

describe('baseExpr', () => {
  it('drops arguments, fallback and formats', () => {
    expect(baseExpr('viewers.balance viewer=user ?? 0 | number')).toBe('viewers.balance');
    expect(baseExpr('random 1 2')).toBeUndefined();
    expect(baseExpr('a |')).toBeUndefined();
  });
});

describe('samples', () => {
  it('walks the samples by path', () => {
    expect(valueSample({ user: { displayName: 'Robin' } }, 'user.displayName | upper')).toBe(
      'Robin',
    );
    expect(valueSample({}, 'user.login')).toBeUndefined();
  });

  it('gives functions a fixed sample', () => {
    expect(valueSample({}, 'random 3 9')).toBe(3);
    expect(valueSample({}, "pick 'x' 'y'")).toBe('x');
    expect(valueSample({}, 'now', 42)).toBe(42);
  });

  it('has an example per type', () => {
    expect(typeExample({ kind: 'number', integer: true })).toBe(1234);
    expect(typeExample({ kind: 'text' })).toBe('Text');
    expect(typeExample({ kind: 'time' }, 7)).toBe(7);
    expect(typeExample(undefined)).toBeUndefined();
  });
});

describe('findNode', () => {
  it('finds a node by its expression, nested ones too', () => {
    expect(findNode(groups, 'user.displayName')?.label).toBe('Display name');
    expect(findNode(groups, 'viewers.balance')?.label).toBe('Balance');
    expect(findNode(groups, 'nope')).toBeUndefined();
  });
});

describe('pillPlainText', () => {
  it('reads a template with its values named and braces as typed', () => {
    expect(pillPlainText("Hi {user}, {{ok}} {viewers.balance | count 'a' 'b'}", groups)).toBe(
      'Hi Command > User, {ok} Viewers > Balance',
    );
  });
});
