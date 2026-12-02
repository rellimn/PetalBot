import { describe, expect, it } from 'vitest';
import { coreContract } from '@petalbot/sdk';
import { chatContract } from '../../../plugins/chat/src/contract.ts';
import { commandsContract } from '../../../plugins/commands/src/contract.ts';
import { currencyContract } from '../../../plugins/currency/src/contract.ts';
import { streamContract } from '../../../plugins/stream/src/contract.ts';
import { twitchContract } from '../../../plugins/twitch/src/contract.ts';
import { variablesContract } from '../../../plugins/variables/src/contract.ts';
import { buildCatalog } from '../src/catalog.ts';

const catalog = buildCatalog(
  [
    chatContract,
    commandsContract,
    currencyContract,
    streamContract,
    twitchContract,
    variablesContract,
    coreContract,
  ].map((contract) => ({ contract, running: true })),
);

describe('first-party flow blocks', () => {
  it('every summary and group resolves', () => {
    const step = (id: string) => catalog.steps.find((s) => s.id === id);
    expect(step('chat.send')?.summary).toBe('text');
    expect(step('chat.reply')?.summary).toBe('text');
    expect(step('chat.findViewer')).toMatchObject({ query: true, group: 'viewers' });
    expect(catalog.values.find((v) => v.id === 'chat.findViewer')).toBeUndefined();
    const blocks = [...catalog.triggers, ...catalog.steps, ...catalog.values];
    expect(blocks.filter((b) => b.group === 'misc').map((b) => b.id)).toEqual([]);
    expect(catalog.skipped).toEqual([]);
  });
});
