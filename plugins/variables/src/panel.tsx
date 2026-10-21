/**
 * The variables plugin's panel: the display overlay's configure form, the Overlay styles page and
 * the dashboard widgets.
 */
import { Palette } from 'lucide-react';
import { definePanel } from '@petalbot/ui-sdk';
import { variablesContract } from './contract.ts';
import { DisplayConfigure } from './panel/DisplayConfigure.tsx';
import { RunFlowWidget } from './panel/RunFlowWidget.tsx';
import { StylesPage } from './panel/StylesPage.tsx';
import { ValueWidget } from './panel/ValueWidget.tsx';

export default definePanel(variablesContract, {
  pages: [{ path: 'styles', title: 'Overlay styles', icon: Palette, component: StylesPage }],
  widgets: {
    value: {
      title: 'Variable',
      description: 'A variable with the buttons you choose',
      minRole: 'mod',
      component: ValueWidget,
    },
    'run-flow': {
      title: 'Run flow',
      description: 'A button that runs a manual flow',
      minRole: 'mod',
      component: RunFlowWidget,
    },
  },
  overlays: { display: { configure: DisplayConfigure } },
});
