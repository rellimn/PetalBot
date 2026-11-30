import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { currencyContract } from '../src/contract.ts';

describe('contract', () => {
  it('has the package version', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
      version: string;
    };
    expect(currencyContract.version).toBe(pkg.version);
  });

  it('marks editing and import as dangerous', () => {
    const { createCurrencies, editCurrencies, transfer } = currencyContract.permissions;
    expect(createCurrencies).not.toHaveProperty('dangerous');
    expect(editCurrencies.dangerous).toBe(true);
    expect(transfer.dangerous).toBe(true);
    // Descriptions say what the permission covers, then why it is dangerous.
    expect(editCurrencies.description).toBe(
      'Change, archive and delete currencies; adjust any balance. Deleting removes every balance and its history.',
    );
    expect(transfer.description).toBe(
      'Import balances into a currency (add or replace) and export them. Replacing overwrites every balance.',
    );
  });

  it('expected is refused with add/remove', () => {
    const viewer = {
      platform: 'twitch',
      id: 'u1',
      login: 'robin',
      displayName: 'Robin',
      connection: 'twitch:robin',
    };
    const input = currencyContract.rpc.adjust.input;
    const base = { currency: 'c', viewer, amount: 5, expected: 3 };
    expect(input.safeParse({ ...base, mode: 'set' }).success).toBe(true);
    expect(input.safeParse({ ...base, mode: 'add' }).success).toBe(false);
    expect(input.safeParse({ ...base, mode: 'remove' }).success).toBe(false);
  });
});
