/**
 * The selected viewer on the Balances page: balance, Adjust (with adjust rights), the other
 * currencies they hold and their history in this currency.
 */
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Spinner, toast } from '@petalbot/ui-sdk';
import type { Viewer } from '@petalbot/sdk';
import { api } from '../client.ts';
import type { Currency } from '../model.ts';
import styles from '../panel.module.css';
import { usePlatforms } from './hooks.ts';
import { PlatformMarker } from './PlatformMarker.tsx';
import { ago, amountText, historyText, unitOf } from './format.ts';

type Mode = 'add' | 'remove' | 'set';

const MODES: readonly { value: Mode; label: string }[] = [
  { value: 'add', label: 'Add' },
  { value: 'remove', label: 'Remove' },
  { value: 'set', label: 'Set to' },
];

export function ViewerCard({
  currency,
  viewer,
  mayAdjust,
  onSwitch,
}: {
  readonly currency: Currency;
  readonly viewer: Viewer;
  readonly mayAdjust: boolean;
  readonly onSwitch: (id: string) => void;
}) {
  const balance = api.currency.balance.useQuery({ currency: currency.id, viewer });
  const others = api.currency.viewerCurrencies.useQuery({
    viewer: { platform: viewer.platform, id: viewer.id },
  });
  const platform = usePlatforms().get(viewer.platform)?.label ?? viewer.platform;
  const amount = balance.data?.ok === true ? balance.data.balance : undefined;
  const otherRows = (others.data ?? []).filter((row) => row.currency !== currency.id);
  return (
    <>
      <Card
        title={viewer.displayName}
        actions={
          <span className={styles.inline}>
            <PlatformMarker platform={viewer.platform} />
            <span className={styles.muted}>{platform}</span>
          </span>
        }
      >
        <div className={styles.form}>
          <div>
            <p className={styles.muted}>{currency.name}</p>
            <p className={styles.big}>{amount === undefined ? '-' : amountText(amount)}</p>
          </div>
          {mayAdjust ? (
            <Adjust currency={currency} viewer={viewer} balance={amount} />
          ) : (
            <p className={styles.muted}>
              {`Mods can't adjust ${currency.name} balances (Viewers > Currencies).`}
            </p>
          )}
          {otherRows.length > 0 ? (
            <div className={styles.form}>
              <span className={styles.muted}>Other currencies</span>
              <table className={styles.table}>
                <tbody>
                  {otherRows.map((row) => (
                    <tr key={row.currency}>
                      <td>
                        <button
                          type="button"
                          className={styles.rowButton}
                          onClick={() => {
                            onSwitch(row.currency);
                          }}
                        >
                          {row.name}
                        </button>
                      </td>
                      <td className={styles.number}>{amountText(row.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </Card>
      <History currency={currency} viewer={viewer} />
    </>
  );
}

function Adjust({
  currency,
  viewer,
  balance,
}: {
  readonly currency: Currency;
  readonly viewer: Viewer;
  /** The balance shown, to say what a removal took. */
  readonly balance: number | undefined;
}) {
  const [mode, setMode] = useState<Mode>('add');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const adjust = api.currency.adjust.useMutation();
  const value = Number(amount);
  const valid = amount !== '' && Number.isInteger(value) && value >= (mode === 'set' ? 0 : 1);
  const apply = () => {
    if (!valid) return;
    adjust.mutate(
      {
        currency: currency.id,
        viewer,
        mode,
        amount: value,
        ...(reason.trim() === '' ? {} : { reason: reason.trim() }),
      },
      {
        onSuccess: (result) => {
          if (!result.ok) return;
          setAmount('');
          setReason('');
          if (mode === 'remove' && balance !== undefined) {
            const taken = balance - result.balance;
            toast({
              title: `Removed ${amountText(taken)} ${unitOf(currency, taken)} from ${viewer.displayName}${taken < value ? ' (all they had)' : ''}`,
              tone: 'success',
            });
          }
        },
      },
    );
  };
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <span className={styles.label}>Adjust {currency.plural}</span>
      <div className={styles.adjustRow}>
        <Select
          className={styles.fit}
          aria-label="Change"
          value={mode}
          onChange={(event) => {
            setMode(event.target.value as Mode);
          }}
          options={MODES}
        />
        <Input
          aria-label="Amount"
          type="number"
          min={mode === 'set' ? 0 : 1}
          step={1}
          placeholder="Amount"
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
          }}
        />
        <Button type="submit" disabled={!valid} loading={adjust.isPending}>
          Apply
        </Button>
      </div>
      <Field label="Reason">
        <Input
          value={reason}
          maxLength={200}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </Field>
    </form>
  );
}

function History({ currency, viewer }: { readonly currency: Currency; readonly viewer: Viewer }) {
  // One cursor per loaded page: the id the page starts before.
  const [pages, setPages] = useState<readonly (number | undefined)[]>([undefined]);
  return (
    <Card title="History">
      <ul className={styles.history}>
        {pages.map((before, index) => (
          <HistoryPage
            key={before ?? 'newest'}
            currency={currency}
            viewer={viewer}
            before={before}
            onOlder={
              index === pages.length - 1
                ? (last) => {
                    setPages([...pages, last]);
                  }
                : undefined
            }
          />
        ))}
      </ul>
    </Card>
  );
}

function HistoryPage({
  currency,
  viewer,
  before,
  onOlder,
}: {
  readonly currency: Currency;
  readonly viewer: Viewer;
  readonly before: number | undefined;
  readonly onOlder: ((last: number) => void) | undefined;
}) {
  const history = api.currency.history.useQuery({
    currency: currency.id,
    viewer: { platform: viewer.platform, id: viewer.id },
    ...(before === undefined ? {} : { before }),
    limit: 25,
  });
  if (history.data === undefined) {
    return (
      <li>
        <Spinner label="Loading history" />
      </li>
    );
  }
  const { entries, more } = history.data;
  const last = entries.at(-1);
  return (
    <>
      {before === undefined && entries.length === 0 ? (
        <li className={styles.muted}>No changes yet.</li>
      ) : null}
      {entries.map((entry) => (
        <li key={entry.id}>
          <span className={entry.delta < 0 ? styles.minus : styles.plus}>
            {`${entry.delta < 0 ? '' : '+'}${amountText(entry.delta)}`}
          </span>
          <span>{historyText(entry)}</span>
          <span className={styles.muted}>{ago(entry.at)}</span>
        </li>
      ))}
      {more && onOlder !== undefined && last !== undefined ? (
        <li>
          <Button
            size="sm"
            onClick={() => {
              onOlder(last.id);
            }}
          >
            Older
          </Button>
        </li>
      ) : null}
    </>
  );
}
