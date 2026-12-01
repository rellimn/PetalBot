/**
 * The selected viewer on the Balances page: their balance with "Adjust..." (with adjust rights),
 * the other currencies they hold and their history in this currency.
 */
import { useState } from 'react';
import {
  Button,
  LoadFailed,
  Spinner,
  Surface,
  SurfaceSection,
  Table,
  Time,
  Toggletip,
} from '@petalbot/ui-sdk';
import type { Viewer } from '@petalbot/sdk';
import { api } from '../client.ts';
import type { Currency } from '../model.ts';
import styles from '../panel.module.css';
import { AdjustPopover } from './AdjustPopover.tsx';
import { amountText, historyText } from './format.ts';
import { usePlatforms } from './hooks.ts';
import { PlatformMarker } from './PlatformMarker.tsx';

export function ViewerDetail({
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
    <Surface
      title={viewer.displayName}
      actions={
        <span className={styles.inline}>
          <PlatformMarker platform={viewer.platform} />
          <span className={styles.muted}>{platform}</span>
        </span>
      }
    >
      <SurfaceSection>
        <div className={styles.balanceRow}>
          <div>
            <p className={styles.muted}>{currency.name}</p>
            {balance.data === undefined && balance.isError ? (
              <LoadFailed
                what="the balance"
                onRetry={() => {
                  void balance.refetch();
                }}
              />
            ) : (
              <p className={styles.balance}>{amount === undefined ? '-' : amountText(amount)}</p>
            )}
          </div>
          {mayAdjust && amount !== undefined ? (
            <AdjustPopover currency={currency} viewer={viewer} balance={amount} />
          ) : null}
        </div>
        {mayAdjust ? null : (
          <p className={styles.permissionNote}>
            {`Mods can't adjust ${currency.plural}.`}
            <Toggletip label="About adjusting">
              Owners allow it per currency under{' '}
              <a href="/p/currency/currencies/setup">Currencies &gt; Setup</a>.
            </Toggletip>
          </p>
        )}
      </SurfaceSection>
      {otherRows.length > 0 ? (
        <SurfaceSection title="Other Currencies">
          <Table label="Other currencies">
            <thead>
              <tr>
                <th>Currency</th>
                <th data-numeric>Balance</th>
              </tr>
            </thead>
            <tbody>
              {otherRows.map((row) => (
                <tr key={row.currency}>
                  <td>
                    <button
                      type="button"
                      className={styles.linkButtonText}
                      onClick={() => {
                        onSwitch(row.currency);
                      }}
                    >
                      {row.name}
                    </button>
                  </td>
                  <td data-numeric>{amountText(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </SurfaceSection>
      ) : null}
      <SurfaceSection title="History">
        <History currency={currency} viewer={viewer} />
      </SurfaceSection>
    </Surface>
  );
}

function History({ currency, viewer }: { readonly currency: Currency; readonly viewer: Viewer }) {
  // One cursor per loaded page: the id the page starts before.
  const [pages, setPages] = useState<readonly (number | undefined)[]>([undefined]);
  return (
    <ul className={styles.history} aria-label="History">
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
        {history.isError ? (
          <LoadFailed
            what="history"
            onRetry={() => {
              void history.refetch();
            }}
          />
        ) : (
          <Spinner label="Loading history" />
        )}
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
          <span className={styles.delta}>
            {`${entry.delta < 0 ? '' : '+'}${amountText(entry.delta)}`}
          </span>
          <span>{historyText(entry)}</span>
          <span className={styles.muted}>
            <Time at={entry.at} />
          </span>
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
