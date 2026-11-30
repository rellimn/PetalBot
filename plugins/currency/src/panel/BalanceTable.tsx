/**
 * The chosen currency's balances in the chosen order (highest first by default), with ranks in the
 * whole currency as a gutter column; the selected viewer's row is marked. A filter that finds
 * nobody offers to look the name up.
 */
import { useState } from 'react';
import {
  Button,
  EmptyState,
  SortHeader,
  Table,
  Time,
  toast,
  type SortState,
} from '@petalbot/ui-sdk';
import type { Viewer } from '@petalbot/sdk';
import { api } from '../client.ts';
import type { BalanceRow, BalanceSort, Currency } from '../model.ts';
import styles from '../panel.module.css';
import { amountText } from './format.ts';
import { PlatformMarker } from './PlatformMarker.tsx';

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
      variant="tertiary"
      loading={finding}
      onClick={() => {
        setFinding(true);
        void find()
          .catch((error: unknown) => {
            toast({
              title: 'Looking up failed',
              description: error instanceof Error ? error.message : String(error),
              tone: 'danger',
            });
          })
          .finally(() => {
            setFinding(false);
          });
      }}
    >
      {`Look up ${typed}`}
    </Button>
  );
}

export function BalanceTable({
  currency,
  entries,
  search,
  selected,
  onSelect,
  sort,
  onSort,
}: {
  readonly currency: Currency;
  readonly entries: readonly BalanceRow[];
  readonly search: string;
  readonly selected: Viewer | undefined;
  readonly onSelect: (viewer: Viewer) => void;
  readonly sort: SortState<BalanceSort>;
  readonly onSort: (key: BalanceSort) => void;
}) {
  if (entries.length === 0) {
    return search === '' ? (
      <EmptyState title={`Nobody has any ${currency.plural} yet.`} />
    ) : (
      <EmptyState title="No matches" action={<LookUp name={search} onFound={onSelect} />}>
        {`No viewer matches "${search}".`}
      </EmptyState>
    );
  }
  return (
    <Table label={`${currency.name} balances`}>
      <thead>
        <tr>
          <th data-gutter>#</th>
          <SortHeader label="Viewer" sortKey="name" sort={sort} onSort={onSort} />
          <SortHeader label={currency.name} sortKey="amount" sort={sort} onSort={onSort} numeric />
          <SortHeader
            label="Last change"
            sortKey="updated"
            sort={sort}
            onSort={onSort}
            className={styles.wideOnly}
          />
        </tr>
      </thead>
      <tbody>
        {entries.map((row) => {
          const isSelected =
            selected?.platform === row.user.platform && selected.id === row.user.id;
          return (
            <tr
              key={`${row.user.platform}:${row.user.id}`}
              className={`${styles.selectableRow ?? ''} ${isSelected ? (styles.selectedRow ?? '') : ''}`}
              onClick={() => {
                onSelect(row.user);
              }}
            >
              <td data-gutter>{row.rank}</td>
              <td>
                <span className={styles.inline}>
                  <PlatformMarker platform={row.user.platform} />
                  <button
                    type="button"
                    className={styles.rowButton}
                    data-text={row.user.displayName}
                    {...(isSelected ? { 'aria-current': true } : {})}
                    onClick={(event) => {
                      // The row selects too; once is enough.
                      event.stopPropagation();
                      onSelect(row.user);
                    }}
                  >
                    {row.user.displayName}
                  </button>
                </span>
              </td>
              <td data-numeric>{amountText(row.amount)}</td>
              <td className={`${styles.muted ?? ''} ${styles.wideOnly ?? ''}`}>
                <Time at={row.updatedAt} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
