/**
 * The commands panel: the Commands page.
 */
import { icons, definePanel } from '@petalbot/ui-sdk';
import { commandsContract } from './contract.ts';
import { CommandsPage } from './panel/CommandsPage.tsx';

export default definePanel(commandsContract, {
  pages: [
    {
      path: 'commands',
      title: 'Commands',
      icon: icons.Terminal,
      group: 'chat',
      minRole: 'mod',
      component: CommandsPage,
    },
  ],
});
