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
    expect(DisplayConfig.parse({})).toEqual({
      template: '',
      startsShown: false,
      looks: [
        {
          name: 'Normal',
          font: '',
          size: 48,
          color: '#ffffff',
          backdrop: '',
          radius: 12,
          image: '',
          css: '',
        },
      ],
      defaultLook: 'Normal',
    });
  });

  it('refuses duplicate look names', () => {
    const result = DisplayConfig.safeParse({ looks: [{ name: 'A' }, { name: 'A' }] });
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
