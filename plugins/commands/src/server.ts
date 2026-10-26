/**
 * The commands server side. Filled in step by step; for now it lists nothing and refuses writes.
 */
import { definePlugin, fail, notAllowed } from '@petalbot/sdk';
import { commandsContract } from './contract.ts';
import { commands, overrides, uses } from './db/schema.ts';

const refused = () => fail(notAllowed, {}, 'Not ready yet');

export default definePlugin(commandsContract, {
  db: { schema: { commands, overrides, uses } },
  setup() {
    return {
      rpc: {
        commands: () => [],
        entryChoices: () => [],
        commandList: () => [],
        argTypes: () => ({}),
        argumentTypes: () => [],
        create: refused,
        update: refused,
        remove: refused,
        updatePlugin: refused,
        setEnabled: refused,
        createForFlows: refused,
      },
    };
  },
});
