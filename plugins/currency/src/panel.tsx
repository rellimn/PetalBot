/**
 * The currency panel: Viewers > Balances and Viewers > Currencies.
 */
import { Coins, Settings2 } from 'lucide-react';
import { definePanel } from '@petalbot/ui-sdk';
import { currencyContract } from './contract.ts';
import { BalancesPage } from './panel/BalancesPage.tsx';
import { SettingsPage } from './panel/SettingsPage.tsx';

export default definePanel(currencyContract, {
  pages: [
    {
      path: 'balances',
      title: 'Balances',
      icon: Coins,
      group: 'viewers',
      minRole: 'mod',
      component: BalancesPage,
    },
    {
      path: 'currencies',
      title: 'Currencies',
      icon: Settings2,
      group: 'viewers',
      minRole: 'mod',
      component: SettingsPage,
    },
  ],
});
