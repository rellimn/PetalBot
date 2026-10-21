import type {
  Catalog,
  Flow,
  Problem,
  Reference,
  SubflowParam,
  Trigger,
  Variable,
} from '@petalbot/flows';
import type { Api, FlowRunSummary, PetalConnection } from '@petalbot/ui-sdk';

// The typed boundary to /api/flows (docs/api/openapi.json). Nothing else casts these responses.

export type { FlowRunSummary };

/** A row of the flow list. */
export interface FlowRow {
  readonly id: string;
  readonly kind: 'flow' | 'subflow';
  readonly name: string;
  readonly enabled: boolean;
  readonly attention: string | null;
  /** The owner lets mods run it from dashboard widgets. */
  readonly modsMayUse: boolean;
  /** What starts the flow (empty for subflows). */
  readonly triggers: readonly Trigger[];
  readonly lastRun?: FlowRunSummary;
  readonly runsToday: number;
  /** Events a trigger's "Only when" skipped today. */
  readonly skippedToday: number;
  /** Flows calling this subflow. */
  readonly usedBy: readonly string[];
  /** A subflow's inputs and outputs (empty for flows). */
  readonly inputs: readonly SubflowParam[];
  readonly outputs: readonly SubflowParam[];
  readonly problems: readonly Problem[];
}

export type VariableRow = Variable & {
  readonly usedBy: readonly string[];
  /** The owner lets mods change it from dashboard widgets. */
  readonly modsMayUse: boolean;
};

export interface FlowList {
  readonly flows: readonly FlowRow[];
  readonly variables: readonly VariableRow[];
}

export interface FlowDetail {
  readonly flow: Flow;
  readonly enabled: boolean;
  readonly attention: string | null;
  readonly modsMayUse: boolean;
  readonly problems: readonly Problem[];
  readonly updatedAt: number;
}

export interface Saved {
  readonly flow: Flow;
  readonly problems: readonly Problem[];
  readonly updatedAt: number;
}

/** One block's record in a run (mirrors the core's executor). */
export interface TraceEntry {
  readonly blockId: string;
  readonly status: 'ok' | 'failed' | 'skipped';
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly outputs?: Readonly<Record<string, unknown>>;
  readonly failure?: { readonly reason: string; readonly code?: string; readonly message: string };
  readonly warnings: readonly string[];
  readonly startedAt: number;
  readonly ms: number;
  readonly lanes?: {
    readonly then?: readonly TraceEntry[];
    readonly else?: readonly TraceEntry[];
    readonly failure?: readonly TraceEntry[];
    readonly iterations?: readonly (readonly TraceEntry[])[];
    readonly subflow?: readonly TraceEntry[];
  };
}

export type RunDetail = FlowRunSummary & {
  readonly record: {
    readonly flow?: Flow;
    readonly trigger?: Readonly<Record<string, unknown>>;
    readonly trace?: readonly TraceEntry[];
    readonly outputs?: Readonly<Record<string, unknown>>;
    readonly truncated?: boolean;
    /** A test run: the "Only when" check a real event with these values would fail. */
    readonly wouldSkip?: string;
  } | null;
};

export interface RecentEvent {
  readonly id: string;
  readonly timestamp: number;
  readonly who?: string;
  readonly summary: string;
  readonly payload: unknown;
}

export interface Preview {
  readonly text: string;
  readonly warnings: readonly string[];
  readonly errors: readonly {
    readonly message: string;
    readonly start: number;
    readonly end: number;
  }[];
}

export interface ViewerValue {
  readonly platform: string;
  readonly userId: string;
  readonly displayName: string;
  readonly value: unknown;
}

export type VariableValues =
  | { readonly scope: 'global'; readonly value: unknown }
  | { readonly scope: 'viewer'; readonly values: readonly ViewerValue[] };

export type ImportResult =
  | { readonly missing: readonly Reference[] }
  | {
      readonly created: {
        readonly flows: readonly string[];
        readonly variables: readonly string[];
      };
    };

/** What a new flow or a save sends: the flow without the fields the server assigns. */
export type FlowInput = Omit<
  Flow,
  'id' | 'schemaVersion' | 'triggers' | 'inputs' | 'outputs' | 'oneAtATime'
> &
  Partial<Pick<Flow, 'triggers' | 'inputs' | 'outputs' | 'oneAtATime'>>;

export type VariableInput = Omit<Variable, 'id' | 'resetOnLive'> & {
  readonly resetOnLive?: boolean;
};

export const flowsKeys = {
  all: ['flows'] as const,
  list: ['flows', 'list'] as const,
  catalog: ['flows', 'catalog'] as const,
  settings: ['flows', 'settings'] as const,
  flow: (id: string) => ['flows', 'flow', id] as const,
  runs: (id: string) => ['flows', 'runs', id] as const,
  run: (runId: string) => ['flows', 'run', runId] as const,
  recent: (trigger: Trigger) => ['flows', 'recent', JSON.stringify(trigger)] as const,
  values: (variableId: string, search: string) => ['flows', 'values', variableId, search] as const,
};

const flowPath = (id: string, action?: string): string =>
  `/api/flows/${encodeURIComponent(id)}${action === undefined ? '' : `/${action}`}`;
const variablePath = (id: string, action?: string): string =>
  `/api/flows/variables/${encodeURIComponent(id)}${action === undefined ? '' : `/${action}`}`;

export const loadCatalog = async (api: Api) => (await api.get('/api/flows/catalog')) as Catalog;

export const loadFlows = async (api: Api) => (await api.get('/api/flows')) as FlowList;

export const loadFlow = async (api: Api, id: string) => (await api.get(flowPath(id))) as FlowDetail;

export const createFlow = async (api: Api, flow: FlowInput) =>
  (await api.post('/api/flows', flow)) as Saved;

export const saveFlow = async (api: Api, flow: Flow) =>
  (await api.put(flowPath(flow.id), flow)) as Saved;

export const deleteFlow = async (api: Api, id: string): Promise<void> => {
  await api.delete(flowPath(id));
};

export const setFlowEnabled = async (api: Api, id: string, enabled: boolean) =>
  (await api.put(flowPath(id, 'enabled'), { enabled })) as FlowDetail;

/** Owner only. */
export const setFlowModsMayUse = async (api: Api, id: string, modsMayUse: boolean) =>
  (await api.put(flowPath(id, 'mods'), { modsMayUse })) as { modsMayUse: boolean };

/** Owner only. */
export const setVariableModsMayUse = async (api: Api, id: string, modsMayUse: boolean) =>
  (await api.put(variablePath(id, 'mods'), { modsMayUse })) as { modsMayUse: boolean };

export const runFlow = async (api: Api, id: string) =>
  (await api.post(flowPath(id, 'run'))) as { runId: string };

/** Starts a test run: of the stored flow, or of `flow` (a draft); `entry` picks the trigger. */
export const testFlow = async (
  api: Api,
  id: string,
  body: { readonly values?: unknown; readonly entry?: number; readonly flow?: Flow },
) => (await api.post(flowPath(id, 'test'), body)) as { runId: string; wouldSkip?: string };

export const loadRuns = async (api: Api, id: string, before?: string) =>
  (
    (await api.get(
      `${flowPath(id, 'runs')}${before === undefined ? '' : `?before=${encodeURIComponent(before)}`}`,
    )) as { runs: FlowRunSummary[] }
  ).runs;

export const loadRun = async (api: Api, runId: string) =>
  (await api.get(`/api/flows/runs/${encodeURIComponent(runId)}`)) as RunDetail;

export const loadRecentEvents = async (api: Api, trigger: Trigger) =>
  ((await api.post('/api/flows/recent-events', { trigger })) as { events: RecentEvent[] }).events;

export const previewTemplate = async (
  api: Api,
  template: string,
  samples: Readonly<Record<string, unknown>>,
) => (await api.post('/api/flows/preview', { template, samples })) as Preview;

export const loadFlowSettings = async (api: Api) =>
  (await api.get('/api/flows/settings')) as { modsMayEdit: boolean };

export const saveFlowSettings = async (api: Api, modsMayEdit: boolean) =>
  (await api.put('/api/flows/settings', { modsMayEdit })) as { modsMayEdit: boolean };

export const exportFlows = async (
  api: Api,
  selection: { readonly flows: readonly string[]; readonly variables: readonly string[] },
) => (await api.post('/api/flows/export', selection)) as Record<string, unknown>;

export const importFlows = async (
  api: Api,
  file: unknown,
  bindings?: Readonly<Record<string, string>>,
) =>
  (await api.post('/api/flows/import', {
    file,
    ...(bindings === undefined ? {} : { bindings }),
  })) as ImportResult;

export const createVariable = async (api: Api, variable: VariableInput) =>
  ((await api.post('/api/flows/variables', variable)) as { variable: Variable }).variable;

export const saveVariable = async (api: Api, id: string, variable: VariableInput) =>
  ((await api.put(variablePath(id), variable)) as { variable: Variable }).variable;

export const deleteVariable = async (api: Api, id: string): Promise<void> => {
  await api.delete(variablePath(id));
};

export const loadVariableValues = async (
  api: Api,
  id: string,
  query: { readonly search?: string; readonly offset?: number } = {},
) => {
  const params = new URLSearchParams();
  if (query.search) params.set('search', query.search);
  if (query.offset) params.set('offset', String(query.offset));
  const search = params.size > 0 ? `?${params.toString()}` : '';
  return (await api.get(`${variablePath(id, 'values')}${search}`)) as VariableValues;
};

export const writeVariableValue = async (
  api: Api,
  id: string,
  value: number | string | boolean,
  viewer?: { readonly platform: string; readonly userId: string; readonly displayName?: string },
) =>
  (
    (await api.put(variablePath(id, 'value'), {
      value,
      ...(viewer === undefined ? {} : { viewer }),
    })) as { value: unknown }
  ).value;

/** The chat connections (the chat plugin's `chat.connections`), for test values. */
export const loadChatConnections = async (connection: PetalConnection) =>
  ((await connection.call('chat.connections', undefined)) as { id: string }[]).map((c) => c.id);
