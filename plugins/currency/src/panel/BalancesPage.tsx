/**
 * Currency > Balances: the chosen currency's balances (or its unclaimed ones), highest first,
 * and the selected viewer's card with Adjust, their other currencies and history.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Card, EmptyState, Input, Spinner, toast } from '@petalbot/ui-sdk';
import type { Viewer } from '@petalbot/sdk';
import { api } from '../client.ts';
import type { Currency } from '../model.ts';
import styles from '../panel.module.css';
import { CurrencyPicker } from './CurrencyPicker.tsx';
import { ago, amountText } from './format.ts';
import { useRights } from './rights.ts';
import { UnclaimedTable } from './UnclaimedTable.tsx';
import { SummaryCard } from './SummaryCard.tsx';
import { ViewerCard } from './ViewerCard.tsx';

/** What `currency.balances` answers. */
type BalancesAnswer = ReturnType<typeof api.currency.balances.useQuery>['data'];

const PAGE = 50;
const MAX_ROWS = 500;

/** The `?currency=` of the page's URL, kept as the user switches. */
function useCurrencyParam(): [string | undefined, (id: string) => void] {
  const [id, setId] = useState(
    () => new URLSearchParams(window.location.search).get('currency') ?? undefined,
  );
  const choose = (next: string) => {
    setId(next);
    const params = new URLSearchParams(window.location.search);
    params.set('currency', next);
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}?${params.toString()}${window.location.hash}`,
    );
  };
  return [id, choose];
}

/** The text after a short pause in typing (the filter searches on the server). */
export function useSettled(text: string, ms = 250): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(text);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [text, ms]);
  return settled;
}

/** Per platform: its label and marker color, from the chat connections. */
export function usePlatforms(): ReadonlyMap<string, { label: string; accent: string | null }> {
  const connections = api.chat.connections.useQuery();
  return new Map(
    (connections.data ?? []).map((connection) => [
      connection.platform,
      { label: connection.platformLabel, accent: connection.accent },
    ]),
  );
}

export function PlatformMarker({ platform }: { readonly platform: string }) {
  const known = usePlatforms().get(platform);
  return (
    <span
      role="img"
      aria-label={known?.label ?? platform}
      title={known?.label ?? platform}
      className={styles.marker}
      style={known?.accent ? { background: known.accent } : undefined}
    />
  );
}

/** Finds a viewer who holds none of the currency yet, so they can be given some. */
function LookUp({
  name,
  onFound,
}: {
  readonly name: string;
  readonly onFound: (viewer: Viewer) => void;
}) {
  const connections = api.chat.connections.useQuery();
  const [finding, setFinding] = useState(false);
  // The default connection first, then the others, until one knows the name.
  const list = [...(connections.data ?? [])].sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault),
  );
  if (list.length === 0) return null;
  const typed = name.replace(/^@/, '');
  const find = async () => {
    for (const connection of list) {
      const found = await api.chat.findViewer.call({ connection: connection.id, name: typed });
      if (found.ok) {
        const { id, login, displayName, platform } = found;
        onFound({ id, login, displayName, platform, connection: found.connection });
        return;
      }
    }
    toast({ title: `No viewer called ${typed}`, tone: 'warning' });
  };
  return (
    <Button
      size="sm"
      loading={finding}
      onClick={() => {
        setFinding(true);
        void find().finally(() => {
          setFinding(false);
        });
      }}
    >
      {`Look up ${typed}`}
    </Button>
  );
}

export function BalancesPage() {
  const currencies = api.currency.currencies.useQuery();
  const [wanted, setWanted] = useCurrencyParam();
  // Kept across currencies: "Other currencies" switches the page but stays on the viewer.
  const [selected, setSelected] = useState<Viewer | undefined>(undefined);
  if (currencies.data === undefined) return <Spinner label="Loading currencies" />;
  const usable = currencies.data.filter((currency) => !currency.archived);
  const current =
    usable.find((currency) => currency.id === wanted) ??
    usable.find((currency) => currency.isDefault) ??
    usable[0];
  if (current === undefined) {
    return <EmptyState title="No currencies yet">Create one on Currency &gt; Settings.</EmptyState>;
  }
  return (
    <div className={styles.page}>
      <CurrencyBalances
        key={current.id}
        currency={current}
        picker={
          <CurrencyPicker currencies={currencies.data} selected={current} onSelect={setWanted} />
        }
        selected={selected}
        onSelect={setSelected}
        onSwitch={setWanted}
      />
    </div>
  );
}

function CurrencyBalances({
  currency,
  picker,
  selected,
  onSelect,
  onSwitch,
}: {
  readonly currency: Currency;
  /** The currency picker, first in the table card. */
  readonly picker: ReactNode;
  readonly selected: Viewer | undefined;
  readonly onSelect: (viewer: Viewer) => void;
  readonly onSwitch: (id: string) => void;
}) {
  const rights = useRights();
  const [view, setView] = useState<'accounts' | 'unclaimed'>('accounts');
  const [filter, setFilter] = useState('');
  const search = useSettled(filter.trim());
  const [limit, setLimit] = useState(PAGE);
  const waiting = api.currency.unclaimed.useQuery({ currency: currency.id, limit: 1 });
  const unclaimedCount = waiting.data?.ok === true ? waiting.data.count : 0;
  const showing = unclaimedCount > 0 ? view : 'accounts';
  const balances = api.currency.balances.useQuery({
    currency: currency.id,
    ...(search === '' ? {} : { search }),
    limit,
  });
  // Holders and total are the whole currency's, whatever the filter.
  const whole = balances.data?.ok === true ? balances.data : undefined;
  return (
    <div className={styles.layout}>
      <Card>
        <div className={styles.form}>
          <div className={styles.inline}>
            {picker}
            <Input
              className={styles.grow}
              aria-label="Filter viewers"
              placeholder="Filter viewers"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setLimit(PAGE);
              }}
            />
            {unclaimedCount > 0 ? (
              <span className={styles.segmented}>
                <Button
                  size="sm"
                  aria-pressed={showing === 'accounts'}
                  className={showing === 'accounts' ? styles.pressed : undefined}
                  onClick={() => {
                    setView('accounts');
                  }}
                >
                  Accounts
                </Button>
                <Button
                  size="sm"
                  aria-pressed={showing === 'unclaimed'}
                  className={showing === 'unclaimed' ? styles.pressed : undefined}
                  onClick={() => {
                    setView('unclaimed');
                  }}
                >
                  Unclaimed ({amountText(unclaimedCount)})
                </Button>
              </span>
            ) : null}
          </div>
          {showing === 'unclaimed' ? (
            <UnclaimedTable
              currency={currency}
              search={search}
              mayAdjust={rights.adjust(currency)}
            />
          ) : (
            <BalanceTable
              currency={currency}
              data={balances.data}
              search={search}
              limit={limit}
              selected={selected}
              onSelect={onSelect}
              onMore={() => {
                setLimit(Math.min(limit + PAGE, MAX_ROWS));
              }}
            />
          )}
        </div>
      </Card>
      <div className={styles.side}>
        {selected === undefined ? (
          <SummaryCard currency={currency} holders={whole?.holders} total={whole?.total} />
        ) : (
          <ViewerCard
            key={`${selected.platform}:${selected.id}`}
            currency={currency}
            viewer={selected}
            mayAdjust={rights.adjust(currency)}
            onSwitch={onSwitch}
          />
        )}
      </div>
    </div>
  );
}

function BalanceTable({
  currency,
  data,
  search,
  limit,
  selected,
  onSelect,
  onMore,
}: {
  readonly currency: Currency;
  readonly data: BalancesAnswer | undefined;
  readonly search: string;
  readonly limit: number;
  readonly selected: Viewer | undefined;
  readonly onSelect: (viewer: Viewer) => void;
  readonly onMore: () => void;
}) {
  if (data === undefined) return <Spinner label="Loading balances" />;
  if (!data.ok) return <p className={styles.muted}>This currency no longer exists.</p>;
  return (
    <>
      {data.entries.length === 0 ? (
        <div className={styles.inline}>
          <span className={styles.muted}>
            {search === '' ? `Nobody has any ${currency.plural} yet.` : 'No viewer matches.'}
          </span>
          {search === '' ? null : <LookUp name={search} onFound={onSelect} />}
        </div>
      ) : (
        <div className={styles.scroller}>
          <table className={styles.table} aria-label="Balances">
            <thead>
              <tr>
                <th>#</th>
                <th>Viewer</th>
                <th className={styles.number}>{currency.name}</th>
                <th>Last change</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((row) => {
                const isSelected =
                  selected?.platform === row.user.platform && selected.id === row.user.id;
                return (
                  <tr
                    key={`${row.user.platform}:${row.user.id}`}
                    className={isSelected ? styles.selectedRow : undefined}
                    aria-selected={isSelected}
                  >
                    <td className={styles.muted}>{row.rank}</td>
                    <td>
                      <span className={styles.inline}>
                        <PlatformMarker platform={row.user.platform} />
                        <button
                          type="button"
                          className={styles.rowButton}
                          onClick={() => {
                            onSelect(row.user);
                          }}
                        >
                          {row.user.displayName}
                        </button>
                      </span>
                    </td>
                    <td className={styles.number}>{amountText(row.amount)}</td>
                    <td className={styles.muted}>{ago(row.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data.more && limit < MAX_ROWS ? (
        <div className={styles.inline}>
          <Button size="sm" onClick={onMore}>
            Load more
          </Button>
        </div>
      ) : null}
    </>
  );
}
