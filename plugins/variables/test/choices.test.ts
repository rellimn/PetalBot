import { describe, expect, it } from 'vitest';
import type { CoreFlowInfo } from '@petalbot/sdk';
import { flowChoices } from '../src/choices.ts';

const flows: CoreFlowInfo[] = [
  { id: 'f1', name: 'Socials', enabled: true, modsMayUse: true },
  { id: 'f2', name: 'Reset season', enabled: true, modsMayUse: false },
];

describe('flowChoices', () => {
  it('filters flows for mods', () => {
    expect(flowChoices(flows, false, 'mod')).toEqual([{ value: 'f1', label: 'Socials' }]);
    expect(flowChoices(flows, true, 'mod')).toHaveLength(2);
    expect(flowChoices(flows, false, 'owner')).toEqual([
      { value: 'f1', label: 'Socials' },
      { value: 'f2', label: 'Reset season' },
    ]);
    expect(flowChoices(flows, false, undefined)).toHaveLength(2);
  });
});
