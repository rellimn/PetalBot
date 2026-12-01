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
    'core.themeOptions': { refreshOn: ['core.listsChanged'] },
    'core.themeTokens': { refreshOn: ['core.listsChanged'] },
    'core.themeTokenDefinitions': { refreshOn: ['core.listsChanged'] },
    'variables.components': { refreshOn: ['variables.componentsChanged', 'core.listsChanged'] },
    'variables.component': { refreshOn: ['variables.componentsChanged'] },
    'variables.overlayState': {
      update: {
        'variables.overlayChanged': (data, event, input) =>
          event.payload.instance === input.instance
            ? { shown: event.payload.shown, mode: event.payload.mode }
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
    // componentsChanged refreshes the components.
    'variables.createComponent': { invalidates: [] },
    'variables.importComponent': { invalidates: [] },
    'variables.updateComponent': { invalidates: [] },
    'variables.renameComponent': { invalidates: [] },
    'variables.deleteComponent': { invalidates: [] },
  },
  failures: {
    'not-allowed': () => "The owner hasn't allowed mods to change this",
    'variable-not-found': () => 'This variable no longer exists.',
    'flow-not-found': () => 'This flow no longer exists.',
    'flow-not-runnable': (failure) => failure.message,
    'overlay-not-found': () => 'This overlay no longer exists.',
    'component-not-found': () => 'This component no longer exists.',
    'component-name-taken': () => 'A component with this name exists.',
    'component-in-use': (failure) => failure.message,
    'too-many-components': (failure) => failure.message,
    'builtin-read-only': () => "Built-in components can't be changed. Make a copy to edit.",
  },
});
