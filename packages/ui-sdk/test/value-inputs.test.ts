import { describe, expect, it } from 'vitest';
import { chosenOf, withInputs, withInputsOn } from '../src/components/ValueInputs.tsx';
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
