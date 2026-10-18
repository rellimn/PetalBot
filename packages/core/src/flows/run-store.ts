import { upgradeFlow, type RunStatus } from '@petalbot/flows';
import type { Sqlite } from '../storage/database.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS petalbot_flow_runs (
  id TEXT PRIMARY KEY,
  flow_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,
  test INTEGER NOT NULL,
  actor TEXT NOT NULL,
  summary TEXT NOT NULL,
  record TEXT
);
CREATE INDEX IF NOT EXISTS petalbot_flow_runs_by_flow ON petalbot_flow_runs (flow_id, started_at);
`;

export const INTERRUPTED = 'Interrupted by restart';

export interface RunSummary {
  readonly id: string;
  readonly flowId: string;
  readonly status: RunStatus | 'running';
  readonly test: boolean;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly summary: string;
  /** Who set it off, as shown (a viewer's name, a panel user, the flow). */
  readonly actor: string;
}

export interface RunStart {
  readonly id: string;
  readonly flowId: string;
  readonly startedAt: number;
  readonly test: boolean;
  readonly actor: string;
}

interface RunRow {
  readonly id: string;
  readonly flow_id: string;
  readonly started_at: number;
  readonly finished_at: number | null;
  readonly status: string;
  readonly test: number;
  readonly actor: string;
  readonly summary: string;
  readonly record: string | null;
}

const SUMMARY = 'id, flow_id, started_at, finished_at, status, test, actor, summary';

/** The run log (`petalbot_flow_runs`). Run ids are ULIDs, so they sort by start. */
export class RunStore {
  readonly #sqlite: Sqlite;
  readonly #now: () => number;

  constructor(sqlite: Sqlite, clock: { readonly now?: () => number } = {}) {
    sqlite.exec(SCHEMA);
    this.#sqlite = sqlite;
    this.#now = clock.now ?? Date.now;
  }

  start(run: RunStart): void {
    this.#sqlite
      .prepare<[string, string, number, number, string]>(
        `INSERT INTO petalbot_flow_runs (id, flow_id, started_at, status, test, actor, summary)
         VALUES (?, ?, ?, 'running', ?, ?, 'Running')`,
      )
      .run(run.id, run.flowId, run.startedAt, run.test ? 1 : 0, run.actor);
  }

  finish(
    id: string,
    result: { readonly status: RunStatus; readonly summary: string; readonly record: unknown },
  ): void {
    this.#sqlite
      .prepare<[number, string, string, string, string]>(
        'UPDATE petalbot_flow_runs SET finished_at = ?, status = ?, summary = ?, record = ? WHERE id = ?',
      )
      .run(this.#now(), result.status, result.summary, JSON.stringify(result.record), id);
  }

  /** Newest first. */
  list(flowId: string, query: { readonly limit: number; readonly before?: string }): RunSummary[] {
    const rows =
      query.before === undefined
        ? this.#sqlite
            .prepare<[string, number], RunRow>(
              `SELECT ${SUMMARY} FROM petalbot_flow_runs WHERE flow_id = ? ORDER BY id DESC LIMIT ?`,
            )
            .all(flowId, query.limit)
        : this.#sqlite
            .prepare<[string, string, number], RunRow>(
              `SELECT ${SUMMARY} FROM petalbot_flow_runs WHERE flow_id = ? AND id < ? ORDER BY id DESC LIMIT ?`,
            )
            .all(flowId, query.before, query.limit);
    return rows.map(toSummary);
  }

  get(id: string): (RunSummary & { readonly record: unknown }) | undefined {
    const row = this.#sqlite
      .prepare<[string], RunRow>(`SELECT ${SUMMARY}, record FROM petalbot_flow_runs WHERE id = ?`)
      .get(id);
    return row === undefined
      ? undefined
      : {
          ...toSummary(row),
          record: row.record === null ? null : upgradeRecord(JSON.parse(row.record)),
        };
  }

  last(flowId: string): RunSummary | undefined {
    return this.list(flowId, { limit: 1 })[0];
  }

  countSince(flowId: string, since: number): number {
    return (
      this.#sqlite
        .prepare<[string, number], { count: number }>(
          'SELECT count(*) AS count FROM petalbot_flow_runs WHERE flow_id = ? AND started_at >= ?',
        )
        .get(flowId, since)?.count ?? 0
    );
  }

  /** Runs still marked running were lost with the previous process. */
  interruptRunning(): number {
    return this.#sqlite
      .prepare<[string, number]>(
        "UPDATE petalbot_flow_runs SET status = 'unfinished', summary = ?, finished_at = ? WHERE status = 'running'",
      )
      .run(INTERRUPTED, this.#now()).changes;
  }

  prune(limits: { readonly perFlow: number; readonly maxAgeMs: number }): void {
    this.#sqlite.transaction(() => {
      this.#sqlite
        .prepare<[number]>(
          "DELETE FROM petalbot_flow_runs WHERE started_at < ? AND status != 'running'",
        )
        .run(this.#now() - limits.maxAgeMs);
      this.#sqlite
        .prepare<[number]>(
          `DELETE FROM petalbot_flow_runs WHERE status != 'running' AND id IN (
             SELECT id FROM (
               SELECT id, row_number() OVER (PARTITION BY flow_id ORDER BY id DESC) AS n FROM petalbot_flow_runs
             ) WHERE n > ?
           )`,
        )
        .run(limits.perFlow);
    })();
  }

  /** Removes the runs of a deleted flow. */
  deleteFlow(flowId: string): void {
    this.#sqlite.prepare<[string]>('DELETE FROM petalbot_flow_runs WHERE flow_id = ?').run(flowId);
  }
}

/** Records keep the flow version that ran; older ones are shown in the current schema. */
function upgradeRecord(record: unknown): unknown {
  if (typeof record !== 'object' || record === null || !('flow' in record)) return record;
  return { ...record, flow: upgradeFlow(record.flow) };
}

function toSummary(row: RunRow): RunSummary {
  return {
    id: row.id,
    flowId: row.flow_id,
    status: row.status as RunStatus | 'running',
    test: row.test === 1,
    startedAt: row.started_at,
    ...(row.finished_at === null ? {} : { finishedAt: row.finished_at }),
    summary: row.summary,
    actor: row.actor,
  };
}
