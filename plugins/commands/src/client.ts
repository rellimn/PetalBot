/**
 * The commands panel client, created once at module scope.
 */
import { createPluginClient } from '@petalbot/ui-sdk';
import { commandsContract } from './contract.ts';

export const api = createPluginClient(commandsContract, {
  queries: { 'commands.commands': { refreshOn: ['commands.changed'] } },
});
