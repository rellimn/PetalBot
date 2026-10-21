import { describe, expect, it } from 'vitest';
import { checkContract } from '@petalbot/sdk';
import { DisplayConfig, variablesContract } from '../src/contract.ts';

describe('variables contract', () => {
  it('passes the contract checks', () => {
    expect(() => {
      checkContract(variablesContract);
    }).not.toThrow();
  });

  it('parses a display config with defaults', () => {
    expect(DisplayConfig.parse({ variable: 'v1' })).toEqual({
      variable: 'v1',
      label: '',
      size: 'medium',
      startsShown: false,
      style: 'preset:counter',
      template: '',
      looks: [
        {
          name: 'Normal',
          font: '',
          size: null,
          color: '',
          backdrop: '',
          radius: null,
          image: '',
          css: '',
        },
      ],
      defaultLook: 'Normal',
    });
  });

  it('needs a variable and a known kind of style', () => {
    expect(DisplayConfig.safeParse({}).success).toBe(false);
    expect(DisplayConfig.safeParse({ variable: 'v1', style: 'nope' }).success).toBe(false);
    for (const style of ['custom', 'preset:counter', 'style:0b5e-4f']) {
      expect(DisplayConfig.safeParse({ variable: 'v1', style }).success).toBe(true);
    }
  });

  it('refuses duplicate look names', () => {
    const result = DisplayConfig.safeParse({
      variable: 'v1',
      looks: [{ name: 'A' }, { name: 'A' }],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Each look needs its own name');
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
