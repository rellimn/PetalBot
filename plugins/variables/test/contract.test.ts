import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkContract } from '@petalbot/sdk';
import { DisplayConfig, variablesContract } from '../src/contract.ts';

describe('variables contract', () => {
  it('passes the contract checks', () => {
    expect(() => {
      checkContract(variablesContract);
    }).not.toThrow();
  });

  it('has the package version', () => {
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'),
    ) as { version: string };
    expect(variablesContract.version).toBe('3.1.1');
    expect(manifest.version).toBe('3.1.1');
  });

  it('parses a display config with defaults', () => {
    expect(DisplayConfig.parse({ variable: 'v1' })).toEqual({
      variable: 'v1',
      component: 'builtin:counter',
      bindings: {},
      startsShown: false,
    });
  });

  it('needs a variable and a known kind of component ref', () => {
    expect(DisplayConfig.safeParse({}).success).toBe(false);
    expect(DisplayConfig.safeParse({ variable: 'v1', component: 'nope' }).success).toBe(false);
    for (const component of ['builtin:counter', 'component:0b5e-4f']) {
      expect(DisplayConfig.safeParse({ variable: 'v1', component }).success).toBe(true);
    }
  });

  it('offers the flow steps', () => {
    const { rpc } = variablesContract;
    expect(rpc.showOverlay.flow.label).toBe('Show overlay');
    expect(rpc.hideOverlay.flow.label).toBe('Hide overlay');
    expect(rpc.switchMode.flow.label).toBe('Switch overlay mode');
    expect('switchLook' in rpc).toBe(false);
  });

  it('starts a new Variable widget without buttons', () => {
    // The generated form shows an unset checkbox as off, so every button defaults to off.
    expect(variablesContract.widgets.value.config.parse({ variable: 'v' })).toEqual({
      variable: 'v',
      plus: false,
      minus: false,
      set: false,
      reset: false,
      amount: 1,
    });
  });
});
