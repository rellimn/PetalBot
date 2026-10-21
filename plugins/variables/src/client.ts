/**
 * The variables plugin's panel client: its own RPCs plus the core's (variables, flows, writes).
 * Writes go straight from the browser to the core, which checks who pressed.
 */
import { coreContract } from '@petalbot/sdk';
import { createPluginClient } from '@petalbot/ui-sdk';
import { variablesContract } from './contract.ts';

export const api = createPluginClient(variablesContract, {
  dependencies: [coreContract],
  queries: {
    'core.variables': { refreshOn: ['core.listsChanged'] },
    'core.manualFlows': { refreshOn: ['core.listsChanged'] },
    'core.permissions': { refreshOn: ['core.listsChanged'] },
    'core.variableValues': {
      update: {
        'core.variableChanged': (data, event) =>
          Object.hasOwn(data, event.payload.variable)
            ? {
                ...data,
                [event.payload.variable]: { name: event.payload.name, value: event.payload.value },
              }
            : data,
      },
    },
    'variables.overlayState': {
      update: {
        'variables.overlayChanged': (data, event, input) =>
          event.payload.instance === input.instance
            ? { shown: event.payload.shown, look: event.payload.look }
            : data,
      },
    },
  },
});
