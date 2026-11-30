/**
 * Unclaimed balances of a currency on the Balances page: imported amounts waiting for their
 * viewer's first chat, sortable by name, amount (the default, highest first) and import time.
 * With adjust rights, each row has "Assign..." (a viewer found by name on the row's platform)
 * and a "..." menu with Delete.
 */
import { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  EditPopover,
  EmptyState,
  Field,
  Input,
  LoadFailed,
  Menu,
  SortHeader,
  Spinner,
  Table,
  Time,
  toast,
  useSort,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { Currency, UnclaimedRow, UnclaimedSort } from '../model.ts';
import styles from '../panel.module.css';
import { amountText, unitOf } from './format.ts';
import { PlatformMarker } from './PlatformMarker.tsx';

const PAGE = 50;
const MAX_ROWS = 500;
const FIRST = { name: 'asc', amount: 'desc', imported: 'desc' } as const;

export function UnclaimedTable({
  currency,
  search,
  mayAdjust,
}: {
  readonly currency: Currency;
  readonly search: string;
  readonly mayAdjust: boolean;
}) {
  // "Load more" counts per search: a new search starts from the first page.
  const [paging, setPaging] = useState({ search, limit: PAGE });
  if (paging.search !== search) setPaging({ search, limit: PAGE });
  const limit = paging.search === search ? paging.limit : PAGE;
  const { sort, toggle } = useSort<UnclaimedSort>({ key: 'amount', dir: 'desc' }, FIRST);
  const onSort = (key: UnclaimedSort) => {
    // Like a new filter: the new order starts at the first page.
    toggle(key);
    setPaging({ search, limit: PAGE });
  };
  const sorted = sort.key !== 'amount' || sort.dir !== 'desc';
  const rows = api.currency.unclaimed.useQuery(
    {
      currency: currency.id,
      ...(search === '' ? {} : { search }),
      limit,
      ...(sorted ? { sort: sort.key, dir: sort.dir } : {}),
    },
    { keepPrevious: true },
  );
  const data = rows.data;
  if (data === undefined) {
    return rows.isError ? (
      <LoadFailed
        what="unclaimed balances"
        onRetry={() => {
          void rows.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading unclaimed balances" />
    );
  }
  if (!data.ok) return <EmptyState title="This currency no longer exists." />;
  const footer =
    search === ''
      ? `${amountText(data.count)} unclaimed`
      : `${amountText(data.matches)} ${data.matches === 1 ? 'match' : 'matches'}`;
  return (
    <>
      {data.entries.length === 0 ? (
        <EmptyState title="No matches">{`No unclaimed balance matches "${search}".`}</EmptyState>
      ) : (
        <Table label="Unclaimed balances">
          <thead>
            <tr>
              <SortHeader label="Name" sortKey="name" sort={sort} onSort={onSort} />
              <SortHeader
                label={currency.name}
                sortKey="amount"
                sort={sort}
                onSort={onSort}
                numeric
              />
              <SortHeader
                label="Imported"
                sortKey="imported"
                sort={sort}
                onSort={onSort}
                className={styles.wideOnly}
              />
              {mayAdjust ? (
                <th data-actions>
                  <span className={styles.visuallyHidden}>Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {data.entries.map((row) => (
              <tr key={`${row.platform}:${row.login}`}>
                <td className={styles.nameCell}>
                  <span className={styles.nameLine} title={row.login}>
                    <PlatformMarker platform={row.platform} />
                    <span className={styles.ellipsis}>{row.login}</span>
                  </span>
                </td>
                <td data-numeric>{amountText(row.amount)}</td>
                <td className={`${styles.muted ?? ''} ${styles.wideOnly ?? ''}`}>
                  <Time at={row.since} />
                </td>
                {mayAdjust ? (
                  <td data-actions>
                    <Actions currency={currency} row={row} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <div className={styles.inline}>
        <span className={`${styles.muted ?? ''} ${styles.grow ?? ''}`}>{footer}</span>
        {data.more && limit < MAX_ROWS ? (
          <Button
            size="sm"
            onClick={() => {
              setPaging({ search, limit: Math.min(limit + PAGE, MAX_ROWS) });
            }}
          >
            Load more
          </Button>
        ) : null}
      </div>
    </>
  );
}

function Actions({ currency, row }: { readonly currency: Currency; readonly row: UnclaimedRow }) {
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const connections = api.chat.connections.useQuery();
  const assign = api.currency.assignUnclaimed.useMutation();
  const remove = api.currency.removeUnclaimed.useMutation({
    success: `Deleted ${row.login}'s unclaimed ${currency.plural}`,
    error: 'Deleting failed',
  });
  const connection = (connections.data ?? []).find(
    (candidate) => candidate.platform === row.platform,
  );
  const typed = name.trim().replace(/^@/, '');

  const submit = async (): Promise<string | null> => {
    if (connection === undefined) return `No chat connection on ${row.platform}`;
    try {
      const found = await api.chat.findViewer.call({ connection: connection.id, name: typed });
      if (!found.ok) return `No viewer called ${typed}`;
      const { id, login, displayName, platform } = found;
      const result = await assign.mutateAsync({
        currency: currency.id,
        platform: row.platform,
        login: row.login,
        viewer: { id, login, displayName, platform, connection: found.connection },
      });
      if (!result.ok) return result.message ?? 'Assigning was refused.';
      toast({
        title: `Assigned ${amountText(row.amount)} ${unitOf(currency, row.amount)} to ${displayName}`,
        tone: 'success',
      });
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };

  return (
    <span className={styles.rowActions}>
      <EditPopover
        label={`Assign ${row.login}`}
        align="end"
        trigger={
          <Button size="sm" variant="ghost">
            Assign...
          </Button>
        }
        onOpen={() => {
          setName('');
        }}
        invalid={typed === '' || connection === undefined}
        submitLabel="Assign"
        failureTitle="Assigning failed"
        onSubmit={submit}
      >
        {connections.data !== undefined && connection === undefined ? (
          <p className={styles.muted}>
            {`No chat connection on ${row.platform}, so names can't be looked up.`}
          </p>
        ) : null}
        <Field label="Viewer name">
          <Input
            value={name}
            placeholder="New name"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
      </EditPopover>
      <Menu
        label={`${row.login} actions`}
        items={[
          {
            label: 'Delete...',
            tone: 'danger',
            onSelect: () => {
              setDeleting(true);
            },
          },
        ]}
      />
      <ConfirmDialog
        open={deleting}
        title={`Delete ${amountText(row.amount)} ${unitOf(currency, row.amount)} waiting for ${row.login}?`}
        message="It can't be brought back."
        confirmLabel="Delete"
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => {
          remove.mutate(
            { currency: currency.id, platform: row.platform, login: row.login },
            {
              onSettled: () => {
                setDeleting(false);
              },
            },
          );
        }}
        onCancel={() => {
          setDeleting(false);
        }}
      />
    </span>
  );
}
