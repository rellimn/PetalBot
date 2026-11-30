/**
 * Unclaimed balances of a currency on the Balances page: imported amounts waiting for their
 * viewer's first chat. With adjust rights, each can be assigned to a viewer found by name or
 * deleted.
 */
import { useState } from 'react';
import { Button, ConfirmDialog, Input, Popover, Spinner, toast } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { Currency, UnclaimedRow } from '../model.ts';
import styles from '../panel.module.css';
import { PlatformMarker } from './PlatformMarker.tsx';
import { ago, amountText, unitOf } from './format.ts';

const PAGE = 50;

export function UnclaimedTable({
  currency,
  search,
  mayAdjust,
}: {
  readonly currency: Currency;
  readonly search: string;
  readonly mayAdjust: boolean;
}) {
  const [limit, setLimit] = useState(PAGE);
  const rows = api.currency.unclaimed.useQuery({
    currency: currency.id,
    ...(search === '' ? {} : { search }),
    limit,
  });
  const data = rows.data;
  if (data === undefined) return <Spinner label="Loading unclaimed balances" />;
  if (!data.ok) return <p className={styles.muted}>This currency no longer exists.</p>;
  return (
    <>
      {data.entries.length === 0 ? (
        <p className={styles.muted}>No unclaimed balance matches.</p>
      ) : (
        <div className={styles.scroller}>
          <table className={styles.table} aria-label="Unclaimed balances">
            <thead>
              <tr>
                <th>Name</th>
                <th className={styles.number}>{currency.name}</th>
                <th>Imported</th>
                {mayAdjust ? <th>Assign or delete</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.entries.map((row) => (
                <tr key={`${row.platform}:${row.login}`}>
                  <td>
                    <span className={styles.inline}>
                      <PlatformMarker platform={row.platform} />
                      {row.login}
                    </span>
                  </td>
                  <td className={styles.number}>{amountText(row.amount)}</td>
                  <td className={styles.muted}>{ago(row.since)}</td>
                  {mayAdjust ? (
                    <td>
                      <Actions currency={currency} row={row} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className={styles.inline}>
        <span className={[styles.muted, styles.grow].join(' ')}>
          {`${amountText(data.count)} unclaimed`}
        </span>
        {data.more ? (
          <Button
            size="sm"
            onClick={() => {
              setLimit(Math.min(limit + PAGE, 500));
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
  const [finding, setFinding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [open, setOpen] = useState(false);
  const connections = api.chat.connections.useQuery();
  const assign = api.currency.assignUnclaimed.useMutation();
  const remove = api.currency.removeUnclaimed.useMutation();
  const connection = (connections.data ?? []).find(
    (candidate) => candidate.platform === row.platform,
  );
  const submit = async () => {
    const typed = name.trim().replace(/^@/, '');
    if (typed === '' || connection === undefined) return;
    setFinding(true);
    try {
      const found = await api.chat.findViewer.call({ connection: connection.id, name: typed });
      if (!found.ok) {
        toast({ title: `No viewer called ${typed}`, tone: 'warning' });
        return;
      }
      const { id, login, displayName, platform } = found;
      assign.mutate(
        {
          currency: currency.id,
          platform: row.platform,
          login: row.login,
          viewer: { id, login, displayName, platform, connection: found.connection },
        },
        {
          onSuccess: (result) => {
            if (!result.ok) return;
            setOpen(false);
            toast({
              title: `Assigned ${amountText(row.amount)} ${unitOf(currency, row.amount)} to ${displayName}`,
              tone: 'success',
            });
          },
        },
      );
    } finally {
      setFinding(false);
    }
  };
  return (
    <>
      <Popover
        label={`Assign ${row.login}`}
        align="end"
        open={open}
        onOpenChange={setOpen}
        trigger={
          <Button size="sm" variant="ghost">
            Assign...
          </Button>
        }
      >
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            // React events cross the popover's portal: keep this from submitting an outer form.
            event.stopPropagation();
            void submit();
          }}
        >
          <Input
            aria-label={`Assign ${row.login} to`}
            placeholder="Viewer name"
            value={name}
            disabled={connection === undefined}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <div className={styles.inline}>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                setDeleting(true);
              }}
            >
              Delete...
            </Button>
            <span className={styles.grow} />
            <Button
              type="submit"
              size="sm"
              variant="primary"
              loading={finding || assign.isPending}
              disabled={name.trim() === '' || connection === undefined}
            >
              Assign
            </Button>
          </div>
        </form>
      </Popover>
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
    </>
  );
}
