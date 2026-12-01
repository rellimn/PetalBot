/**
 * The currency panel: one Viewers > Currencies page with the tabs Balances (the live view, first)
 * and Setup (currencies and their options).
 */
import { Coins } from 'lucide-react';
import { definePanel } from '@petalbot/ui-sdk';
import { currencyContract } from './contract.ts';
import { BalancesPage } from './panel/BalancesPage.tsx';
import { SettingsPage } from './panel/SettingsPage.tsx';

export default definePanel(currencyContract, {
  pages: [
    {
      path: 'currencies',
      title: 'Currencies',
      icon: Coins,
      group: 'viewers',
      minRole: 'mod',
      tabs: [
        { path: 'balances', title: 'Balances', component: BalancesPage },
        { path: 'setup', title: 'Setup', component: SettingsPage },
      ],
    },
  ],
  // The Balances page was its own sidebar entry before.
  redirects: { balances: 'currencies/balances' },
});
