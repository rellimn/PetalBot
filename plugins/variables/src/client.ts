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
    'variables.styles': { refreshOn: ['variables.stylesChanged', 'core.listsChanged'] },
    'variables.overlayState': {
      update: {
        'variables.overlayChanged': (data, event, input) =>
          event.payload.instance === input.instance
            ? { shown: event.payload.shown, look: event.payload.look }
            : data,
      },
    },
  },
  mutations: {
    // The core's events keep every view live; a press needs no extra refetch.
    'core.setVariable': { invalidates: [] },
    'core.addToVariable': { invalidates: [] },
    'core.resetVariable': { invalidates: [] },
    'core.runFlow': { invalidates: [] },
    'variables.showOverlay': { invalidates: [] },
    'variables.hideOverlay': { invalidates: [] },
    // stylesChanged refreshes the styles list.
    'variables.createStyle': { invalidates: [] },
    'variables.updateStyle': { invalidates: [] },
    'variables.renameStyle': { invalidates: [] },
    'variables.deleteStyle': { invalidates: [] },
  },
  failures: {
    'not-allowed': () => "The owner hasn't allowed mods to change this",
    'variable-not-found': () => 'This variable no longer exists.',
    'flow-not-found': () => 'This flow no longer exists.',
    'flow-not-runnable': (failure) => failure.message,
    'overlay-not-found': () => 'This overlay no longer exists.',
    'style-not-found': () => 'This style no longer exists.',
    'style-name-taken': () => 'A style with this name exists.',
    'style-in-use': (failure) => failure.message,
    'too-many-styles': (failure) => failure.message,
  },
});
