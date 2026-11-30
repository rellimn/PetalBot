import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { choiceRpcs, type Block, type Catalog, type Flow } from '@petalbot/flows';
import { useChoiceLists } from '@petalbot/ui-sdk/host';
import { Button, EmptyState, Spinner, Tag, Time, useApi, useToast } from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import {
  flowsKeys,
  loadFlow,
  loadRun,
  loadRuns,
  type FlowList,
  type FlowRunSummary,
  type RunDetail,
  type TraceEntry,
} from './api.ts';
import { Canvas } from './Canvas.tsx';
import { RunBadge, useFlowsData } from './FlowsPage.tsx';
import { useFlowsLive } from './live.ts';
import { readDraft } from './draft.ts';
import { contextOf, triggerLabel } from './values.ts';
import styles from './flows.module.css';

/** Trace entries by block id; loops show their `iteration` (1-based, default 1). */
export function traceIndex(
  trace: readonly TraceEntry[],
  iteration: ReadonlyMap<string, number>,
): Map<string, TraceEntry> {
  const index = new Map<string, TraceEntry>();
  const add = (entries: readonly TraceEntry[]) => {
    for (const entry of entries) {
      index.set(entry.blockId, entry);
      const lanes = entry.lanes;
      if (!lanes) continue;
      for (const lane of [lanes.then, lanes.else, lanes.failure]) if (lane) add(lane);
      const iterations = lanes.iterations;
      if (iterations && iterations.length > 0) {
        const chosen = Math.min(iteration.get(entry.blockId) ?? 1, iterations.length);
        add(iterations[chosen - 1] ?? []);
      }
    }
  };
  add(trace);
  return index;
}

export function RunsPage() {
  useFlowsLive();
  const api = useApi();
  const toast = useToast();
  const params = useParams({ strict: false });
  const flowId = params.flowId ?? '';
  const { catalog, list } = useFlowsData();
  const detail = useQuery({
    queryKey: flowsKeys.flow(flowId),
    queryFn: () => loadFlow(api, flowId),
  });
  const runs = useQuery({ queryKey: flowsKeys.runs(flowId), queryFn: () => loadRuns(api, flowId) });
  const [older, setOlder] = useState<readonly FlowRunSummary[]>([]);
  const [end, setEnd] = useState(false);
  const [loading, setLoading] = useState(false);
  const all = [
    ...(runs.data ?? []),
    ...older.filter((o) => !runs.data?.some((r) => r.id === o.id)),
  ];
  const selectedId = params.runId ?? all[0]?.id;

  const loadMore = async () => {
    const last = all.at(-1);
    if (!last) return;
    setLoading(true);
    try {
      const page = await loadRuns(api, flowId, last.id);
      setOlder([...older, ...page]);
      if (page.length < 50) setEnd(true);
    } catch (error) {
      toast({ title: 'Loading runs failed', description: errorText(error), tone: 'danger' });
    } finally {
      setLoading(false);
    }
  };

  let content: ReactNode;
  if (runs.isPending) content = <Spinner label="Loading runs" />;
  else if (runs.isError) {
    content = <EmptyState title="Runs could not be loaded">{errorText(runs.error)}</EmptyState>;
  } else if (all.length === 0) {
    content =
      detail.data?.flow.kind === 'subflow' ? (
        <EmptyState title="No test runs yet">
          Test runs of this subflow show here; real calls show in the runs of the flows that call
          it.
        </EmptyState>
      ) : (
        <EmptyState title="No runs yet">Runs show here when the flow starts.</EmptyState>
      );
  } else {
    content = (
      <div className={styles.runs}>
        <nav aria-label="Runs" className={styles.runList}>
          <ul>
            {all.map((summary) => (
              <li key={summary.id}>
                <Link
                  to="/flows/$flowId/runs/$runId"
                  params={{ flowId, runId: summary.id }}
                  className={styles.runItem}
                  aria-current={summary.id === selectedId ? 'page' : undefined}
                >
                  <span className={styles.runWhen}>
                    {/* With seconds: runs of the same minute stay apart. */}
                    <Time at={summary.startedAt} format="diagnostic" />
                  </span>
                  <span className={styles.inline}>
                    <RunBadge status={summary.status} />
                    {summary.test ? <Tag>Test</Tag> : null}
                  </span>
                  <span className={styles.muted}>{summary.actor}</span>
                </Link>
              </li>
            ))}
          </ul>
          {end || runs.data.length < 50 ? null : (
            <Button
              size="sm"
              variant="ghost"
              loading={loading}
              onClick={() => {
                void loadMore();
              }}
            >
              Load more
            </Button>
          )}
        </nav>
        <div className={styles.runDetail}>
          {selectedId === undefined || !catalog.data || !list.data ? null : (
            <RunView
              key={selectedId}
              runId={selectedId}
              summary={all.find((r) => r.id === selectedId)}
              catalog={catalog.data}
              list={list.data}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/flows/$flowId" params={{ flowId }} className={styles.back}>
          {detail.data?.flow.name ?? 'Flow'} &gt;
        </Link>
        <h1>Runs</h1>
        {readDraft(flowId) === undefined ? null : (
          <Link
            to="/flows/$flowId"
            params={{ flowId }}
            search={{ edit: true }}
            className={styles.open}
          >
            Back to editing
          </Link>
        )}
      </header>
      {content}
    </div>
  );
}

function RunView({
  runId,
  summary,
  catalog,
  list,
}: {
  readonly runId: string;
  readonly summary: FlowRunSummary | undefined;
  readonly catalog: Catalog;
  readonly list: FlowList;
}) {
  const api = useApi();
  const run = useQuery({ queryKey: flowsKeys.run(runId), queryFn: () => loadRun(api, runId) });
  if (run.isPending) return <Spinner label="Loading the run" />;
  if (run.isError)
    return <EmptyState title="The run could not be loaded">{errorText(run.error)}</EmptyState>;
  const data: RunDetail = run.data;
  const status = summary?.status ?? data.status;
  const header = (
    <div className={styles.runHead}>
      <RunBadge status={status} />
      {data.test ? <Tag>Test</Tag> : null}
      <span>{data.summary}</span>
      {data.finishedAt === undefined ? null : (
        <span className={styles.muted}>{String(data.finishedAt - data.startedAt)} ms</span>
      )}
      <span className={styles.muted}>by {data.actor}</span>
      {startedBy(data, catalog, list) === undefined ? null : (
        <span className={styles.muted}>{startedBy(data, catalog, list)}</span>
      )}
    </div>
  );
  const note =
    data.record?.wouldSkip === undefined ? null : (
      <p className={styles.attention}>
        A real event like this would be skipped: {data.record.wouldSkip}
      </p>
    );
  const flow = data.record?.flow;
  if (status === 'running' || !flow) {
    return (
      <>
        {header}
        {note}
        <p className={styles.muted}>
          {status === 'running' ? 'The steps appear when the run ends.' : 'No trace was recorded.'}
        </p>
      </>
    );
  }
  return (
    <>
      {header}
      {note}
      {data.record.truncated === true ? (
        <p className={styles.muted}>The run was long; later steps are not recorded.</p>
      ) : null}
      <TraceCanvas
        flow={flow}
        entries={data.record.trace ?? []}
        catalog={catalog}
        list={list}
        start={<ValueLines kind="got" values={data.record.trigger} />}
      />
      {data.record.outputs === undefined ? null : (
        <div className={styles.traceDetail}>
          <ValueLines kind="gave" values={data.record.outputs} />
        </div>
      )}
    </>
  );
}

/** "Started by <trigger>" from the run's `trigger` value, when the flow has several. */
function startedBy(data: RunDetail, catalog: Catalog, list: FlowList): string | undefined {
  const which = data.record?.trigger?.trigger;
  const flow = data.record?.flow;
  if (flow === undefined || flow.triggers.length < 2) return undefined;
  if (typeof which !== 'object' || which === null || !('entry' in which)) return undefined;
  const trigger = flow.triggers[Number(which.entry) - 1];
  return trigger === undefined
    ? undefined
    : `Started by ${triggerLabel(trigger, catalog, list.variables)}`;
}

/** A flow drawn with a run's trace; a subflow's steps are drawn inside its Run subflow step. */
function TraceCanvas({
  flow,
  entries,
  catalog,
  list,
  label,
  start,
}: {
  readonly flow: Flow;
  readonly entries: readonly TraceEntry[];
  readonly catalog: Catalog;
  readonly list: FlowList;
  readonly label?: string;
  /** Shown under the trigger: the values the run started with. */
  readonly start?: ReactNode;
}) {
  const [iterations, setIterations] = useState<ReadonlyMap<string, number>>(new Map());
  const trace = traceIndex(entries, iterations);
  const choices = useChoiceLists(choiceRpcs(catalog));
  return (
    <Canvas
      flow={flow}
      context={contextOf(catalog, list, choices)}
      problems={[]}
      trace={trace}
      {...(label === undefined ? {} : { label })}
      {...(start === undefined ? {} : { start })}
      detail={(block) => {
        const entry = trace.get(block.id);
        const inner = entry?.lanes?.subflow;
        return (
          <>
            <TraceDetail
              block={block}
              entry={entry}
              iteration={iterations.get(block.id) ?? 1}
              onIteration={(n) => {
                setIterations(new Map(iterations).set(block.id, n));
              }}
            />
            {block.type === 'runSubflow' && inner && inner.length > 0 ? (
              <SubflowTrace
                subflowId={block.subflow}
                name={block.name}
                entries={inner}
                catalog={catalog}
                list={list}
              />
            ) : null}
          </>
        );
      }}
    />
  );
}

function SubflowTrace({
  subflowId,
  name,
  entries,
  catalog,
  list,
}: {
  readonly subflowId: string;
  readonly name: string;
  readonly entries: readonly TraceEntry[];
  readonly catalog: Catalog;
  readonly list: FlowList;
}) {
  const api = useApi();
  // The subflow as it is now: runs don't record the subflow version they called.
  const subflow = useQuery({
    queryKey: flowsKeys.flow(subflowId),
    queryFn: () => loadFlow(api, subflowId),
  });
  if (subflow.isPending) return <Spinner label="Loading the subflow" />;
  if (subflow.isError) {
    return (
      <ul className={styles.problemList} aria-label={`Subflow ${name}`}>
        {entries.map((entry) => (
          <li key={entry.blockId}>
            {entry.blockId}: {entry.failure?.message ?? entry.status}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <TraceCanvas
      flow={subflow.data.flow}
      entries={entries}
      catalog={catalog}
      list={list}
      label={`Subflow ${name}`}
    />
  );
}

/** One line per value; objects and lists in full, as JSON. */
export function ValueLines({
  kind,
  values,
}: {
  readonly kind: string;
  readonly values: Readonly<Record<string, unknown>> | undefined;
}) {
  if (values === undefined) return null;
  return (
    <>
      {Object.entries(values).map(([key, value]) => (
        <div key={key} className={styles.valueLine}>
          <span className={styles.lineKey}>{kind}</span>
          <span>{key}:</span>{' '}
          {typeof value === 'object' && value !== null ? (
            <pre className={styles.json}>{JSON.stringify(value, null, 2)}</pre>
          ) : (
            <span>{value === undefined ? 'nothing' : JSON.stringify(value)}</span>
          )}
        </div>
      ))}
    </>
  );
}

const isErrorReason = (reason: string) =>
  reason === 'platform-error' || reason === 'rate-limited' || reason === 'error';

function TraceDetail({
  block,
  entry,
  iteration,
  onIteration,
}: {
  readonly block: Block;
  readonly entry: TraceEntry | undefined;
  readonly iteration: number;
  readonly onIteration: (n: number) => void;
}) {
  if (entry === undefined) return null;
  const count = entry.lanes?.iterations?.length ?? 0;
  return (
    <div className={styles.traceDetail}>
      <p className={styles.line}>
        <span className={styles.lineKey}>
          {entry.status === 'skipped' ? 'skipped' : `${entry.status}, ${String(entry.ms)} ms`}
        </span>
      </p>
      {(block.type === 'forEach' || block.type === 'repeat') && count > 0 ? (
        <span className={styles.inline} role="group" aria-label="Iterations">
          {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              className={styles.iteration}
              aria-label={`Iteration ${String(n)}`}
              aria-pressed={n === iteration}
              onClick={() => {
                onIteration(n);
              }}
            >
              {n}
            </button>
          ))}
        </span>
      ) : null}
      <ValueLines kind="used" values={entry.inputs} />
      <ValueLines kind="gave" values={entry.outputs} />
      {entry.failure ? (
        <p className={isErrorReason(entry.failure.reason) ? styles.failError : styles.failOutcome}>
          <span className={styles.lineKey}>
            {entry.failure.reason}
            {entry.failure.code === undefined ? '' : ` (${entry.failure.code})`}:
          </span>{' '}
          {entry.failure.message}
        </p>
      ) : null}
      {entry.warnings.map((warning) => (
        <p key={warning} className={styles.attention}>
          {warning}
        </p>
      ))}
    </div>
  );
}
