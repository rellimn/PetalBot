import { chatContract } from '../../../plugins/chat/src/contract.ts';
import { counterContract } from '../../../plugins/counter/src/contract.ts';
import { streamContract } from '../../../plugins/stream/src/contract.ts';
import { buildCatalog } from '../src/catalog.ts';
import type { Block, Flow, Setting, Variable } from '../src/schema.ts';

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
    name: 'Test',
    triggers: [{ type: 'event', event: 'chat.message', major: 4, filter: {} }],
    inputs: [],
    outputs: [],
    oneAtATime: false,
    blocks: [],
    ...overrides,
  };
}

export function step(
  id: string,
  call: string,
  settings: Record<string, Setting> = {},
  extra: Partial<Extract<Block, { type: 'step' }>> = {},
): Block {
  const [plugin = '', member = ''] = call.split('.');
  const major = catalog.plugins.find((p) => p.id === plugin)?.version.split('.')[0] ?? '0';
  return {
    id,
    name: catalog.steps.find((s) => s.id === call)?.label ?? call,
    type: 'step',
    call: { plugin, member, major: Number(major) },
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
