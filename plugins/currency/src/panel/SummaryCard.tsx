/**
 * The Balances page's side column before a viewer is selected: the currency at a glance.
 */
import { Badge, Card } from '@petalbot/ui-sdk';
import type { Currency } from '../model.ts';
import styles from '../panel.module.css';
import { amountText } from './format.ts';

function earningText(currency: Currency): string {
  const { earning } = currency;
  if (!earning.enabled) return 'Earn while watching: off';
  const extras = [
    earning.chatterBonus > 0 ? `+${amountText(earning.chatterBonus)} for chatters` : '',
    earning.subscriberBonus > 0 ? `+${amountText(earning.subscriberBonus)} for subscribers` : '',
  ].filter((part) => part !== '');
  const base = `Earn while watching: ${amountText(earning.amount)} every ${String(earning.minutes)} min`;
  return extras.length === 0 ? base : `${base} (${extras.join(', ')})`;
}

export function SummaryCard({
  currency,
  holders,
  total,
}: {
  readonly currency: Currency;
  /** Of the whole currency; undefined while loading. */
  readonly holders: number | undefined;
  readonly total: number | undefined;
}) {
  return (
    <Card
      title={
        <span className={styles.inline}>
          {currency.name}
          {currency.isDefault ? <Badge>Default</Badge> : null}
        </span>
      }
    >
      <div className={styles.form}>
        {holders === undefined || total === undefined ? null : (
          <div>
            <p
              className={styles.big}
            >{`${amountText(holders)} ${holders === 1 ? 'viewer' : 'viewers'}`}</p>
            <p className={styles.muted}>{`${amountText(total)} ${currency.plural} in total`}</p>
          </div>
        )}
        <p className={styles.muted}>{earningText(currency)}</p>
      </div>
    </Card>
  );
}
