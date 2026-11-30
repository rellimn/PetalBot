/**
 * The commands panel client: its own RPCs plus the core's variables. Created once at module
 * scope.
 */
import { coreContract } from '@petalbot/sdk';
import { createPluginClient } from '@petalbot/ui-sdk';
import { commandsContract } from './contract.ts';

export const api = createPluginClient(commandsContract, {
  dependencies: [coreContract],
  queries: {
    'commands.commands': { refreshOn: ['commands.changed'] },
    'commands.argumentTypes': { refreshOn: ['commands.changed'] },
    'commands.problemTexts': { refreshOn: ['commands.changed'] },
    'core.variables': { refreshOn: ['core.listsChanged'] },
  },
  mutations: {
    // commands.changed refreshes the list.
    'commands.create': { invalidates: [] },
    'commands.update': { invalidates: [] },
    'commands.remove': { invalidates: [] },
    'commands.updatePlugin': { invalidates: [] },
    'commands.setEnabled': { invalidates: [] },
    'commands.createForFlows': { invalidates: [] },
    'commands.setProblemTexts': { invalidates: [] },
    'commands.setProblemText': { invalidates: [] },
    'commands.removePlugin': { invalidates: [] },
  },
  failures: {
    'command-name-taken': (failure) => `!${failure.error.name} already exists.`,
    'command-not-found': () => 'This command no longer exists.',
    'too-many-commands': () => 'You have the maximum of 200 commands.',
    'not-allowed': () => "The owner hasn't allowed mods to change commands.",
    'command-running': (failure) =>
      `!${failure.error.command} is still running: only a stopped plugin's command can be removed.`,
    'problem-text-unknown': () => 'This message no longer exists.',
  },
});
