/**
 * The variables plugin's panel: the display overlay's configure form and the dashboard widgets.
 */
import { definePanel } from '@petalbot/ui-sdk';
import { variablesContract } from './contract.ts';
import { DisplayConfigure } from './panel/DisplayConfigure.tsx';

const NotYet = () => null;

export default definePanel(variablesContract, {
  widgets: {
    value: { title: 'Variable', minRole: 'mod', component: NotYet },
    'run-flow': { title: 'Run flow', minRole: 'mod', component: NotYet },
  },
  overlays: { display: { configure: DisplayConfigure } },
});
