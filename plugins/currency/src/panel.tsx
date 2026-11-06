/**
 * The currency panel: Currency > Balances and Currency > Settings.
 */
import { Coins, Settings2 } from 'lucide-react';
import { definePanel } from '@petalbot/ui-sdk';
import { currencyContract } from './contract.ts';
import { BalancesPage } from './panel/BalancesPage.tsx';
import { SettingsPage } from './panel/SettingsPage.tsx';

export default definePanel(currencyContract, {
  pages: [
    { path: 'balances', title: 'Balances', icon: Coins, minRole: 'mod', component: BalancesPage },
    {
      path: 'settings',
      title: 'Settings',
      icon: Settings2,
      minRole: 'mod',
      component: SettingsPage,
    },
  ],
});
