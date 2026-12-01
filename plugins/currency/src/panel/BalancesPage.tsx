/**
 * Viewers > Balances: the chosen currency's balances (or its unclaimed ones), highest first, with
 * a line about the whole currency; the selected viewer's balance, Adjust, their other currencies
 * and history beside it (a screen of its own on phones).
 */
import { useState } from 'react';
import {
  Button,
  ButtonLink,
  EmptyState,
  FilterInput,
  ListDetail,
  LoadFailed,
  SegmentedControl,
  Spinner,
  useSort,
  type SortState,
} from '@petalbot/ui-sdk';
import type { Viewer } from '@petalbot/sdk';
import { api } from '../client.ts';
import type { BalanceSort, Currency } from '../model.ts';
import styles from '../panel.module.css';
import { BalanceTable } from './BalanceTable.tsx';
import { CurrencyPicker } from './CurrencyPicker.tsx';
import { amountText } from './format.ts';
import { useSettled } from './hooks.ts';
import { useRights } from './rights.ts';
import { SummaryLine } from './SummaryLine.tsx';
import { UnclaimedTable } from './UnclaimedTable.tsx';
import { ViewerDetail } from './ViewerDetail.tsx';

const PAGE = 50;
const MAX_ROWS = 500;
const BALANCE_SORT: SortState<BalanceSort> = { key: 'amount', dir: 'desc' };
const BALANCE_FIRST = { name: 'asc', amount: 'desc', updated: 'desc' } as const;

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

export function BalancesPage() {
  const currencies = api.currency.currencies.useQuery();
  const canCreate = useRights().create;
  const [wanted, setWanted] = useCurrencyParam();
  // Kept across currencies: "Other currencies" switches the page but stays on the viewer.
  const [selected, setSelected] = useState<Viewer | undefined>(undefined);
  // On narrow widths: whether the viewer replaces the table.
  const [showDetail, setShowDetail] = useState(false);
  if (currencies.data === undefined) {
    return currencies.isError ? (
      <LoadFailed
        what="currencies"
        onRetry={() => {
          void currencies.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading currencies" />
    );
  }
  const usable = currencies.data.filter((currency) => !currency.archived);
  const current =
    usable.find((currency) => currency.id === wanted) ??
    usable.find((currency) => currency.isDefault) ??
    usable[0];
  if (current === undefined) {
    return (
      <EmptyState
        title="No currencies yet"
        action={
          canCreate ? (
            // A plain link: the panel switches to the Setup tab, which opens the New dialog.
            <ButtonLink variant="tertiary" href="/p/currency/currencies/setup?new=1">
              Create a currency
            </ButtonLink>
          ) : undefined
        }
      >
        Viewers collect balances once a currency exists.
      </EmptyState>
    );
  }
  return (
    <div className={styles.page}>
      <CurrencyBalances
        key={current.id}
        currency={current}
        currencies={currencies.data}
        selected={selected}
        showDetail={showDetail && selected !== undefined}
        onSelect={(viewer) => {
          setSelected(viewer);
          setShowDetail(true);
        }}
        onBack={() => {
          setShowDetail(false);
        }}
        onSwitch={setWanted}
      />
    </div>
  );
}

function CurrencyBalances({
  currency,
  currencies,
  selected,
  showDetail,
  onSelect,
  onBack,
  onSwitch,
}: {
  readonly currency: Currency;
  readonly currencies: readonly Currency[];
  readonly selected: Viewer | undefined;
  readonly showDetail: boolean;
  readonly onSelect: (viewer: Viewer) => void;
  readonly onBack: () => void;
  readonly onSwitch: (id: string) => void;
}) {
  const rights = useRights();
  const [view, setView] = useState<'accounts' | 'unclaimed'>('accounts');
  const [filter, setFilter] = useState('');
  const search = useSettled(filter.trim());
  const [limit, setLimit] = useState(PAGE);
  const { sort, toggle } = useSort<BalanceSort>(BALANCE_SORT, BALANCE_FIRST);
  // The default order isn't sent, so the plain query stays the one other parts of the page share.
  const sorted = sort.key !== BALANCE_SORT.key || sort.dir !== BALANCE_SORT.dir;
  const waiting = api.currency.unclaimed.useQuery({ currency: currency.id, limit: 1 });
  const unclaimedCount = waiting.data?.ok === true ? waiting.data.count : 0;
  const showing = unclaimedCount > 0 ? view : 'accounts';
  const balances = api.currency.balances.useQuery(
    {
      currency: currency.id,
      ...(search === '' ? {} : { search }),
      limit,
      ...(sorted ? { sort: sort.key, dir: sort.dir } : {}),
    },
    // The last rows stay while a new filter, sort or "Load more" loads (no blinking numbers).
    { keepPrevious: true },
  );
  // Holders and total are the whole currency's, whatever the filter.
  const answer = balances.data;
  const whole = answer?.ok === true ? answer : undefined;

  let table;
  if (showing === 'unclaimed') {
    table = (
      <UnclaimedTable currency={currency} search={search} mayAdjust={rights.adjust(currency)} />
    );
  } else if (answer === undefined) {
    table = balances.isError ? (
      <LoadFailed
        what="balances"
        onRetry={() => {
          void balances.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading balances" />
    );
  } else if (!answer.ok) {
    table = <EmptyState title="This currency no longer exists." />;
  } else {
    table = (
      <>
        <BalanceTable
          currency={currency}
          entries={answer.entries}
          search={search}
          selected={selected}
          onSelect={onSelect}
          sort={sort}
          onSort={(key) => {
            // Like a new filter: the new order starts at the first page.
            toggle(key);
            setLimit(PAGE);
          }}
        />
        {answer.more && limit < MAX_ROWS ? (
          <div className={styles.inline}>
            <Button
              size="sm"
              loading={balances.isFetching && balances.isPlaceholderData}
              onClick={() => {
                setLimit(Math.min(limit + PAGE, MAX_ROWS));
              }}
            >
              Load more
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  // Straight on the page like the Variables and Flows tables: nothing here is a save scope.
  const list = (
    <>
      {/* Right-aligned: the picker outermost, the segment that comes and goes innermost. */}
      <div className={styles.toolbar}>
        <div className={styles.grow}>
          <FilterInput
            label="Filter viewers"
            value={filter}
            onChange={(next) => {
              setFilter(next);
              setLimit(PAGE);
            }}
          />
        </div>
        {unclaimedCount > 0 ? (
          <SegmentedControl
            label="Show"
            options={[
              { value: 'accounts', label: 'Accounts' },
              { value: 'unclaimed', label: `Unclaimed (${amountText(unclaimedCount)})` },
            ]}
            value={showing}
            onChange={setView}
          />
        ) : null}
        <CurrencyPicker currencies={currencies} selected={currency} onSelect={onSwitch} />
      </div>
      <SummaryLine currency={currency} holders={whole?.holders} total={whole?.total} />
      {table}
    </>
  );

  return (
    <ListDetail
      grow="list"
      // Unclaimed rows can't be selected: that view takes the full width (the viewer comes back).
      showDetail={showDetail && showing === 'accounts'}
      backLabel="Balances"
      onBack={onBack}
      list={list}
      detail={
        showing === 'unclaimed' ? null : selected === undefined ? (
          <EmptyState title="Select a viewer to see their balance and history." />
        ) : (
          <ViewerDetail
            key={`${selected.platform}:${selected.id}`}
            currency={currency}
            viewer={selected}
            mayAdjust={rights.adjust(currency)}
            onSwitch={onSwitch}
          />
        )
      }
    />
  );
}
