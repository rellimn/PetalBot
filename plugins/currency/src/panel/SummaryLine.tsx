/**
 * One line about the whole currency (whatever the filter): holders, the total and earning.
 */
import { Tag } from '@petalbot/ui-sdk';
import type { Currency } from '../model.ts';
import styles from '../panel.module.css';
import { amountText } from './format.ts';

export function summaryText(currency: Currency, holders: number, total: number): string {
  const { earning } = currency;
  const viewers = `${amountText(holders)} ${holders === 1 ? 'viewer' : 'viewers'}`;
  const sum = `${amountText(total)} ${total === 1 ? currency.singular : currency.plural}`;
  if (!earning.enabled) return `${viewers} - ${sum} - earning off`;
  const extras = [
    earning.chatterBonus > 0 ? `+${amountText(earning.chatterBonus)} chatters` : '',
    earning.subscriberBonus > 0 ? `+${amountText(earning.subscriberBonus)} subscribers` : '',
  ].filter((part) => part !== '');
  const earn = `earn ${amountText(earning.amount)} every ${String(earning.minutes)} min`;
  return `${viewers} - ${sum} - ${extras.length === 0 ? earn : `${earn} (${extras.join(', ')})`}`;
}

export function SummaryLine({
  currency,
  holders,
  total,
}: {
  readonly currency: Currency;
  /** Of the whole currency; undefined while loading. */
  readonly holders: number | undefined;
  readonly total: number | undefined;
}) {
  if (holders === undefined || total === undefined) return null;
  return (
    <p className={styles.summary}>
      <span>{summaryText(currency, holders, total)}</span>
      {currency.isDefault ? <Tag>Default</Tag> : null}
    </p>
  );
}
