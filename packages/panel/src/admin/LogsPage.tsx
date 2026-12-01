import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  Button,
  EmptyState,
  Field,
  LoadFailed,
  Notification,
  Select,
  Spinner,
  Status,
  Time,
  useApi,
  useConnection,
  usePlugins,
  type LogEntry,
  type LogLevel,
} from '@petalbot/ui-sdk';
import { loadLogs } from '../app/endpoints.ts';
import { OwnerOnly } from '../app/OwnerOnly.tsx';
import { errorText } from '../plugins/actions.tsx';
import styles from './admin.module.css';
import { DataDetails } from './DataDetails.tsx';
import { DiagnosticTable } from './DiagnosticTable.tsx';
import tableStyles from './DiagnosticTable.module.css';
import { hasData } from './format.ts';
import { frameBatcher } from './live.ts';
import { PageHeader } from '../shell/PageHeader.tsx';

export const LOG_PAGE_SIZE = 200;
/** Live entries kept while the page is open (shown on top of the cached history). */
const LIVE_LIMIT = 1000;

const LEVELS: readonly { value: LogLevel; label: string }[] = [
  { value: 'debug', label: 'Everything' },
  { value: 'info', label: 'Info and up' },
  { value: 'warn', label: 'Warnings and errors' },
  { value: 'error', label: 'Errors only' },
];
const RANK: Readonly<Record<LogLevel, number>> = { debug: 0, info: 1, warn: 2, error: 3 };
/** Only warnings and errors are coloured. */
function Level({ level }: { readonly level: LogLevel }) {
  if (level === 'warn') return <Status tone="warning">warn</Status>;
  if (level === 'error') return <Status tone="danger">error</Status>;
  return <>{level}</>;
}

export function LogsPage() {
  return (
    <OwnerOnly>
      <LogsContent />
    </OwnerOnly>
  );
}

function LogsContent() {
  const api = useApi();
  const connection = useConnection();
  const plugins = usePlugins();
  const [plugin, setPlugin] = useState('');
  const [level, setLevel] = useState<LogLevel>('debug');
  const [live, setLive] = useState<readonly LogEntry[]>([]);

  const queryClient = useQueryClient();
  useEffect(() => {
    let received = 0;
    const batch = frameBatcher<LogEntry>((entries) => {
      setLive((current) => [...entries.toReversed(), ...current].slice(0, LIVE_LIMIT));
      // Live entries start to drop off at the cap: let the history catch up first, so nothing
      // falls into a gap between the two.
      received += entries.length;
      if (received >= LIVE_LIMIT) {
        received = 0;
        void queryClient.invalidateQueries({ queryKey: ['logs'] });
      }
    });
    const stop = connection.streamLogs((entry) => {
      batch.push(entry);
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
        // The core may have restarted (log ids start again at 1) and entries logged while the
        // socket was down are missing: start over from the history.
        setLive([]);
        void queryClient.invalidateQueries({ queryKey: ['logs'] });
      }
      wasOpen = open;
    });
  }, [connection, queryClient]);

  const history = useInfiniteQuery({
    queryKey: ['logs', plugin, level],
    refetchOnMount: 'always',
    queryFn: ({ pageParam }) =>
      loadLogs(api, {
        ...(plugin === '' ? {} : { plugin }),
        ...(level === 'debug' ? {} : { level }),
        ...(pageParam === undefined ? {} : { before: pageParam }),
        limit: LOG_PAGE_SIZE,
      }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => (page.length < LOG_PAGE_SIZE ? undefined : page.at(-1)?.id),
  });

  const loaded = history.data?.pages.flat() ?? [];
  const newest = loaded[0]?.id ?? 0;
  const matches = (entry: LogEntry): boolean =>
    RANK[entry.level] >= RANK[level] &&
    (plugin === '' || (plugin === 'core' ? entry.plugin === undefined : entry.plugin === plugin));
  const entries = [...live.filter((entry) => entry.id > newest && matches(entry)), ...loaded];

  const filtered = plugin !== '' || level !== 'debug';
  const pluginName = (id: string | undefined): string =>
    id === undefined ? 'Core' : (plugins.get(id)?.name ?? id);

  let body;
  if (history.data === undefined) {
    body = history.isError ? (
      <LoadFailed
        what="the logs"
        onRetry={() => {
          void history.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading logs" />
    );
  } else if (entries.length === 0) {
    body = filtered ? (
      <EmptyState
        title="No matches"
        action={
          <Button
            onClick={() => {
              setPlugin('');
              setLevel('debug');
            }}
          >
            Show everything
          </Button>
        }
      >
        No log entry matches these filters.
      </EmptyState>
    ) : (
      <EmptyState title="No log entries">Entries show here as they are logged.</EmptyState>
    );
  } else {
    body = (
      <DiagnosticTable label="Log entries" columns={['Time', 'Level', 'Plugin', 'Message']}>
        {entries.map((entry) => (
          <tr key={entry.id} role="row">
            <td role="cell" data-label="Time" data-first="" className={tableStyles.muted}>
              <Time at={entry.time} format="diagnostic" />
            </td>
            <td role="cell" data-label="Level" data-first="">
              <Level level={entry.level} />
            </td>
            <td role="cell" data-label="Plugin" data-first="" className={tableStyles.muted}>
              {pluginName(entry.plugin)}
            </td>
            <td role="cell" data-label="Message" className={tableStyles.message}>
              <div>{entry.message}</div>
              {hasData(entry.data) ? <DataDetails label="data" value={entry.data} /> : null}
            </td>
          </tr>
        ))}
      </DiagnosticTable>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Logs" pinKey="/admin/logs" />
      <div className={styles.toolbar}>
        <Field label="Plugin">
          <Select
            value={plugin}
            onChange={(event) => {
              setPlugin(event.target.value);
            }}
            options={[
              { value: '', label: 'All' },
              { value: 'core', label: 'Core' },
              ...[...plugins.values()]
                .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
                .map((info) => ({ value: info.id, label: info.name })),
            ]}
          />
        </Field>
        <Field label="Level">
          <Select
            value={level}
            onChange={(event) => {
              setLevel(event.target.value as LogLevel);
            }}
            options={LEVELS}
          />
        </Field>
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
