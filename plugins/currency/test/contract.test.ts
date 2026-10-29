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
  });
});
