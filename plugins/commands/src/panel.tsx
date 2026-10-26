/**
 * The commands panel: the Commands page.
 */
import { Card, definePanel } from '@petalbot/ui-sdk';
import { commandsContract } from './contract.ts';

function CommandsPage() {
  return <Card title="Commands">Coming soon.</Card>;
}

export default definePanel(commandsContract, {
  pages: [{ path: 'commands', title: 'Commands', minRole: 'mod', component: CommandsPage }],
});
