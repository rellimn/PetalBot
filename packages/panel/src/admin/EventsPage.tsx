import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { EventEnvelope } from '@petalbot/sdk';
import {
  Button,
  EmptyState,
  FilterInput,
  LoadFailed,
  Notification,
  Spinner,
  Time,
  useApi,
  useConnection,
  usePlugins,
} from '@petalbot/ui-sdk';
import { loadEvents } from '../app/endpoints.ts';
import { OwnerOnly } from '../app/OwnerOnly.tsx';
import { errorText } from '../plugins/actions.tsx';
import styles from './admin.module.css';
import { DataDetails } from './DataDetails.tsx';
import { DiagnosticTable } from './DiagnosticTable.tsx';
import tableStyles from './DiagnosticTable.module.css';
import { hasData } from './format.ts';
import { frameBatcher } from './live.ts';
import { PageHeader } from '../shell/PageHeader.tsx';

const EVENT_PAGE_SIZE = 100;
const LIVE_LIMIT = 1000;

export function EventsPage() {
  return (
    <OwnerOnly>
      <EventsContent />
    </OwnerOnly>
  );
}

function EventsContent() {
  const api = useApi();
  const connection = useConnection();
  const plugins = usePlugins();
  const [filter, setFilter] = useState('');
  const [live, setLive] = useState<readonly EventEnvelope[]>([]);

  const queryClient = useQueryClient();
  useEffect(() => {
    let received = 0;
    const batch = frameBatcher<EventEnvelope>((events) => {
      setLive((current) => [...events.toReversed(), ...current].slice(0, LIVE_LIMIT));
      // Live events start to drop off at the cap: let the history catch up first, so nothing
      // falls into a gap between the two.
      received += events.length;
      if (received >= LIVE_LIMIT) {
        received = 0;
        void queryClient.invalidateQueries({ queryKey: ['events'] });
      }
    });
    const stop = connection.inspect((event) => {
      batch.push(event);
    });
    return () => {
      stop();
      batch.cancel();
    };
  }, [connection, queryClient]);

  useEffect(() => {
    let wasOpen = connection.status === 'open';
    return connection.state.subscribe((state) => {
      const open = state.status === 'open';
      if (open && !wasOpen) {
        // The core may have restarted (event ids start over) and events sent while the socket
        // was down are missing: start over from the history.
        setLive([]);
        void queryClient.invalidateQueries({ queryKey: ['events'] });
      }
      wasOpen = open;
    });
  }, [connection, queryClient]);

  const history = useInfiniteQuery({
    queryKey: ['events'],
    refetchOnMount: 'always',
    queryFn: ({ pageParam }) => loadEvents(api, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => (page.length < EVENT_PAGE_SIZE ? undefined : page.at(-1)?.id),
  });

  const loaded = history.data?.pages.flat() ?? [];
  const newest = loaded[0]?.id ?? '';
  const needle = filter.trim().toLowerCase();
  // Like Logs' Plugin column: the plugin's name, the core as "Core".
  const sourceName = (id: string): string =>
    id === 'core' ? 'Core' : (plugins.get(id)?.name ?? id);
  const events = [...live.filter((event) => event.id > newest), ...loaded].filter((event) =>
    event.name.toLowerCase().includes(needle),
  );

  let body;
  if (history.data === undefined) {
    body = history.isError ? (
      <LoadFailed
        what="the events"
        onRetry={() => {
          void history.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading events" />
    );
  } else if (events.length === 0) {
    body =
      needle !== '' ? (
        <EmptyState
          title="No matches"
          action={
            <Button
              onClick={() => {
                setFilter('');
              }}
            >
              Show everything
            </Button>
          }
        >
          No event name contains "{filter.trim()}".
        </EmptyState>
      ) : (
        <EmptyState title="No events">Events show here as they happen.</EmptyState>
      );
  } else {
    body = (
      <DiagnosticTable label="Events" columns={['Time', 'Event', 'Source', 'Payload']}>
        {events.map((event) => (
          <tr key={event.id} role="row">
            <td role="cell" data-label="Time" data-first="" className={tableStyles.muted}>
              <Time at={event.timestamp} format="diagnostic" />
            </td>
            <td role="cell" data-label="Event" data-first="">
              {event.name}
            </td>
            <td role="cell" data-label="Source" data-first="" className={tableStyles.muted}>
              {sourceName(event.source)}
              {event.depth > 0 ? `, depth ${String(event.depth)}` : ''}
            </td>
            <td
              role="cell"
              data-label="Payload"
              data-empty={hasData(event.payload) ? undefined : ''}
            >
              {hasData(event.payload) ? (
                <DataDetails label="payload" value={event.payload} />
              ) : (
                <span className={tableStyles.muted}>-</span>
              )}
            </td>
          </tr>
        ))}
      </DiagnosticTable>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Events" pinKey="/admin/events" />
      <div className={styles.toolbar}>
        <FilterInput label="Filter by name" value={filter} onChange={setFilter} />
      </div>
      {body}
      {history.data !== undefined && history.hasNextPage ? (
        <div className={styles.older}>
          {history.isFetchNextPageError ? (
            <Notification tone="danger" title="Loading older entries failed">
              {errorText(history.error)}
            </Notification>
          ) : null}
          <Button
            loading={history.isFetchingNextPage}
            onClick={() => {
              void history.fetchNextPage();
            }}
          >
            Load older
          </Button>
        </div>
      ) : null}
    </div>
  );
}
