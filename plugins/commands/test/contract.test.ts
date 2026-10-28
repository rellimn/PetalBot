import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCatalog } from '@petalbot/flows';
import { commandsContract } from '../src/contract.ts';

describe('commands contract', () => {
  it('declares the command trigger with typed args', () => {
    const catalog = buildCatalog([{ contract: commandsContract, running: true }]);
    const trigger = catalog.triggers.find((t) => t.id === 'commands.command');
    expect(trigger).toMatchObject({
      label: 'Command used',
      root: 'command',
      hasUser: true,
      hasConnection: true,
      fieldsFrom: {
        by: 'commandId',
        at: 'args',
        rpc: 'commands.argTypes',
        refreshOn: 'commands.changed',
      },
    });
    expect(trigger?.filter.commandId?.type).toMatchObject({
      kind: 'text',
      create: { rpc: 'commands.createForFlows', label: 'command' },
    });
    expect(catalog.steps.find((s) => s.id === 'commands.setEnabled')?.label).toBe(
      'Turn command on/off',
    );
  });

  it('versions the package with the contract', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
      version: string;
      petalbot: { dependencies: Record<string, string> };
    };
    expect(pkg.version).toBe(commandsContract.version);
    expect(commandsContract.version).toBe('1.2.0');
    expect(pkg.petalbot.dependencies).toEqual({
      chat: '^4.1.0',
      stream: '^2.2.0',
      core: '^2.0.0',
    });
  });
});
