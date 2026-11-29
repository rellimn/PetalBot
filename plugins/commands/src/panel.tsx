/**
 * The commands panel: the Commands page.
 */
import { Terminal } from 'lucide-react';
import { definePanel } from '@petalbot/ui-sdk';
import { commandsContract } from './contract.ts';
import { CommandsPage } from './panel/CommandsPage.tsx';

export default definePanel(commandsContract, {
  pages: [
    {
      path: 'commands',
      title: 'Commands',
      icon: Terminal,
      group: 'chat',
      minRole: 'mod',
      component: CommandsPage,
    },
  ],
});
