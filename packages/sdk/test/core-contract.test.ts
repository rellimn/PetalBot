import { describe, expect, it } from 'vitest';
import { checkContract, coreContract } from '../src/index.ts';

describe('coreContract', () => {
  it('declares the core contract', () => {
    expect(() => {
      checkContract(coreContract);
    }).not.toThrow();
    expect(coreContract.id).toBe('core');
    expect(coreContract.version).toBe('2.2.0');
    expect(Object.keys(coreContract.permissions)).toEqual([
      'editFlows',
      'editVariables',
      'editThemes',
    ]);
    expect(coreContract.events.permissionsChanged.expose).toEqual(['panel']);
    expect(coreContract.rpc.themeTokens.expose).toEqual({ panel: 'mod' });
    expect(coreContract.rpc.setVariable.expose).toEqual({ panel: 'mod' });
    expect(coreContract.rpc.variableValues.expose).toEqual({ panel: 'mod', overlay: true });
    expect('expose' in coreContract.rpc.overlays).toBe(false);
    expect(coreContract.events.variableChanged.expose).toEqual(['panel', 'overlay']);
  });
});
