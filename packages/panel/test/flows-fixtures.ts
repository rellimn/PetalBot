import { buildCatalog, type Block, type Flow, type Setting, type Variable } from '@petalbot/flows';
import { chatContract } from '../../../plugins/chat/src/contract.ts';
import { counterContract } from '../../../plugins/counter/src/contract.ts';
import { streamContract } from '../../../plugins/stream/src/contract.ts';
import type { FlowDetail, FlowRow, FlowRunSummary, VariableRow } from '../src/flows/api.ts';
import type { Handler } from './harness.tsx';

export const catalog = buildCatalog([
  { contract: chatContract, running: true },
  { contract: streamContract, running: true },
  { contract: counterContract, running: true },
]);

export const FLOW_ID = '01JAAAAAAAAAAAAAAAAAAAAAAA';
export const SUBFLOW_ID = '01JBBBBBBBBBBBBBBBBBBBBBBB';
export const HUGS_ID = '01JCCCCCCCCCCCCCCCCCCCCCCC';
export const RAIDS_ID = '01JDDDDDDDDDDDDDDDDDDDDDDD';

export const fixed = (value: unknown): Setting => ({ kind: 'fixed', value });
export const value = (expr: string): Setting => ({ kind: 'value', expr, ifMissing: 'stop' });
export const text = (template: string): Setting => ({ kind: 'text', template });

export function flow(overrides: Partial<Flow> = {}): Flow {
  return {
    schemaVersion: 2,
    id: FLOW_ID,
    kind: 'flow',
    name: 'Greeter',
    triggers: [{ type: 'event', event: 'chat.message', major: 4, filter: {} }],
    inputs: [],
    outputs: [],
    oneAtATime: false,
    blocks: [],
    ...overrides,
  };
}

export function subflow(overrides: Partial<Flow> = {}): Flow {
  const base: Flow = { ...flow({ id: SUBFLOW_ID, kind: 'subflow', name: 'Thank' }) };
  base.triggers = [];
  return { ...base, ...overrides };
}

export function step(
  id: string,
  call: string,
  settings: Record<string, Setting> = {},
  extra: Partial<Extract<Block, { type: 'step' }>> = {},
): Extract<Block, { type: 'step' }> {
  const [plugin = '', member = ''] = call.split('.');
  const found = catalog.steps.find((s) => s.id === call);
  return {
    id,
    name: found?.label ?? call,
    type: 'step',
    call: { plugin, member, major: found?.major ?? 1 },
    settings,
    onFailure: { mode: 'stop' },
    ...extra,
  };
}

export const hugs: Variable = {
  id: HUGS_ID,
  name: 'hugs',
  scope: 'viewer',
  type: 'number',
  default: 0,
  resetOnLive: false,
};
export const raids: Variable = {
  id: RAIDS_ID,
  name: 'raids',
  scope: 'global',
  type: 'number',
  default: 0,
  resetOnLive: true,
};

export function run(overrides: Partial<FlowRunSummary> = {}): FlowRunSummary {
  return {
    id: '01JRUN00000000000000000001',
    flowId: FLOW_ID,
    status: 'done',
    test: false,
    startedAt: Date.UTC(2026, 9, 18, 12, 0, 0),
    finishedAt: Date.UTC(2026, 9, 18, 12, 0, 1),
    summary: '',
    actor: 'mia',
    ...overrides,
  };
}

export function rowOf(stored: Flow, overrides: Partial<FlowRow> = {}): FlowRow {
  return {
    id: stored.id,
    kind: stored.kind,
    name: stored.name,
    enabled: false,
    attention: null,
    modsMayUse: false,
    triggers: stored.triggers,
    runsToday: 0,
    skippedToday: 0,
    usedBy: [],
    inputs: stored.inputs,
    outputs: stored.outputs,
    problems: [],
    ...overrides,
  };
}

export function detailOf(stored: Flow, overrides: Partial<FlowDetail> = {}): FlowDetail {
  return {
    flow: stored,
    enabled: false,
    attention: null,
    modsMayUse: false,
    problems: [],
    updatedAt: 1000,
    ...overrides,
  };
}

export interface FlowsServer {
  flows: Flow[];
  rows?: Partial<Record<string, Partial<FlowRow>>>;
  variables: VariableRow[];
  modsMayEdit: boolean;
  updatedAt: Record<string, number>;
}

/** Fake `/api/flows` routes over mutable state (list, catalog, settings, each flow). */
export function flowRoutes(state: FlowsServer): Record<string, Handler> {
  const routes: Record<string, Handler> = {
    'GET /api/flows': () => ({
      flows: state.flows.map((stored) => rowOf(stored, state.rows?.[stored.id])),
      variables: state.variables,
    }),
    'GET /api/flows/catalog': () => catalog,
    'GET /api/flows/settings': () => ({ modsMayEdit: state.modsMayEdit }),
    'PUT /api/flows/settings': ({ body }) => {
      state.modsMayEdit = (body as { modsMayEdit: boolean }).modsMayEdit;
      return { modsMayEdit: state.modsMayEdit };
    },
  };
  for (const stored of state.flows) {
    routes[`PUT /api/flows/${stored.id}`] = ({ body }) => {
      const saved = body as Flow;
      state.flows = state.flows.map((f) => (f.id === saved.id ? saved : f));
      state.updatedAt[saved.id] = (state.updatedAt[saved.id] ?? 1000) + 1;
      return { flow: saved, problems: [], updatedAt: state.updatedAt[saved.id] };
    };
    routes[`PUT /api/flows/${stored.id}/mods`] = ({ body }) => body;
    routes[`GET /api/flows/${stored.id}`] = () => {
      const current = state.flows.find((f) => f.id === stored.id) ?? stored;
      return detailOf(current, {
        updatedAt: state.updatedAt[stored.id] ?? 1000,
        ...(state.rows?.[stored.id]?.enabled === true ? { enabled: true } : {}),
        attention: state.rows?.[stored.id]?.attention ?? null,
      });
    };
  }
  return routes;
}

export const server = (overrides: Partial<FlowsServer> = {}): FlowsServer => ({
  flows: [],
  variables: [],
  modsMayEdit: false,
  updatedAt: {},
  ...overrides,
});
