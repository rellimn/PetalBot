import { describe, expect, it } from 'vitest';
import {
  choiceSelect,
  chosenOf,
  withInputs,
  withInputsOn,
} from '../src/components/ValueInputs.tsx';
import type { ValueNode } from '../src/values/values.ts';

const balance: ValueNode = {
  expr: 'viewers.balance',
  key: 'balance',
  label: 'Balance',
  type: { kind: 'number', integer: true },
  optional: false,
  children: [],
  inputs: [
    { name: 'viewer', label: 'Viewer', type: { kind: 'viewer' }, optional: false, initial: 'user' },
    {
      name: 'currency',
      label: 'Currency',
      type: { kind: 'text', choice: 'currencies' },
      optional: true,
    },
  ],
};

describe('value inputs', () => {
  it('reads back what it wrote, for path and choice inputs', () => {
    const chosen = { viewer: 'steps.#a.viewer', currency: 'Points' };
    expect(withInputs(balance, chosen)).toBe(
      "viewers.balance viewer=steps.#a.viewer currency='Points'",
    );
    expect(chosenOf(balance, withInputs(balance, chosen))).toEqual(chosen);
  });

  it('reads inputs left as they start as their start', () => {
    expect(chosenOf(balance, 'viewers.balance')).toEqual({ viewer: 'user', currency: '' });
  });

  it('changes the inputs of a source and keeps its fallback and formats', () => {
    expect(
      withInputsOn('viewers.balance ?? 0 | number', balance, { viewer: 'target', currency: '' }),
    ).toBe('viewers.balance viewer=target ?? 0 | number');
  });
});

describe('choiceSelect', () => {
  const choices = [
    { value: 'c1', label: 'Gems' },
    { value: 'c2', label: 'Old', hidden: true },
  ];

  it('offers visible choices by value and shows a stored value or label as chosen', () => {
    expect(choiceSelect(choices, 'c1', 'Default')).toEqual({
      selected: 'c1',
      options: [
        { value: '', label: 'Default' },
        { value: 'c1', label: 'Gems' },
      ],
    });
    expect(choiceSelect(choices, 'Gems', 'Default').selected).toBe('c1');
  });

  it('keeps a hidden or unknown stored choice visible', () => {
    expect(choiceSelect(choices, 'c2', 'Default').options).toContainEqual({
      value: 'c2',
      label: 'Old',
    });
    const unknown = choiceSelect(choices, 'gone', 'Default');
    expect(unknown.selected).toBe('gone');
    expect(unknown.options).toContainEqual({ value: 'gone', label: 'gone' });
  });
});
