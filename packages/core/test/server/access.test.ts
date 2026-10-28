import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ContractShape } from '@petalbot/sdk';
import { ContractRegistry } from '../../src/contract-registry.ts';
import { checkCall, checkSubscribe, type ContractLookup } from '../../src/server/gateway/access.ts';
import type { ClientIdentity } from '../../src/server/identity.ts';
import { alertsContract, modUser, ownerUser } from './fixtures.ts';

const registry = new ContractRegistry();
registry.register(alertsContract);
const lookup: ContractLookup = {
  contract: (id) => registry.get(id),
  eventDef: (name) => registry.event(name),
  rpcDef: (name) => registry.rpc(name),
  allows: () => true,
};

const owner: ClientIdentity = { kind: 'panel', sessionId: 's1', user: ownerUser };
const mod: ClientIdentity = { kind: 'panel', sessionId: 's2', user: modUser };
const overlay = {
  kind: 'overlay',
  instanceId: 'i1',
  pluginId: 'alerts',
  overlay: 'box',
} as const satisfies ClientIdentity;
const gone: ClientIdentity = { ...overlay, overlay: 'removed' };
const stopped: ClientIdentity = { ...overlay, pluginId: 'quotes' };

const codeOf = (access: ReturnType<typeof checkSubscribe>) => (access.ok ? 'ok' : access.code);

describe('checkSubscribe', () => {
  it.each([
    [mod, 'alerts.shown', 'ok'],
    [mod, 'alerts.internal', 'forbidden'],
    [mod, 'alerts.nope', 'not_found'],
    [mod, 'chat.message', 'unavailable'],
    [mod, 'malformed', 'not_found'],
    [overlay, 'alerts.shown', 'ok'],
    [overlay, 'alerts.internal', 'forbidden'],
    [gone, 'alerts.shown', 'forbidden'],
    [stopped, 'alerts.shown', 'unavailable'],
  ] as const)('%#: %o subscribing to %s -> %s', (identity, name, expected) => {
    expect(codeOf(checkSubscribe(identity, name, lookup))).toBe(expected);
  });
});

describe('checkCall', () => {
  it.each([
    [mod, 'alerts.recent', 'ok'],
    [mod, 'alerts.clear', 'forbidden'],
    [owner, 'alerts.clear', 'ok'],
    [owner, 'alerts.hidden', 'forbidden'],
    [owner, 'alerts.nope', 'not_found'],
    [owner, 'chat.send', 'unavailable'],
    [overlay, 'alerts.recent', 'ok'],
    [overlay, 'alerts.clear', 'forbidden'],
    [stopped, 'alerts.recent', 'unavailable'],
  ] as const)('%#: %o calling %s -> %s', (identity, name, expected) => {
    expect(codeOf(checkCall(identity, name, lookup))).toBe(expected);
  });
});

describe('checkCall with a permission', () => {
  const guarded = {
    id: 'p',
    version: '1.0.0',
    permissions: { editX: { label: 'Edit X', description: 'X.' } },
    rpc: {
      doX: { output: z.object({}), expose: { panel: 'mod', permission: 'editX' } },
      readX: {
        kind: 'query',
        output: z.object({}),
        expose: { panel: 'mod', overlay: true, permission: 'editX' },
      },
    },
    overlays: { box: { config: z.object({}), events: [], rpc: ['p.readX'] } },
  } as const satisfies ContractShape;
  const contracts = new ContractRegistry();
  contracts.register(guarded);
  const consulted: string[] = [];
  const withGrant = (granted: boolean): ContractLookup => ({
    contract: (id) => contracts.get(id),
    eventDef: (name) => contracts.event(name),
    rpcDef: (name) => contracts.rpc(name),
    allows: (_role, name) => {
      consulted.push(name);
      return granted;
    },
  });
  const box: ClientIdentity = { kind: 'overlay', instanceId: 'i2', pluginId: 'p', overlay: 'box' };

  it('refuses a mod without the permission', () => {
    expect(checkCall(mod, 'p.doX', withGrant(false))).toEqual({
      ok: false,
      code: 'forbidden',
      message: 'RPC "p.doX" is not allowed for mods: Edit X',
    });
    expect(consulted).toContain('p.editX');
  });

  it('lets a mod with the permission and every owner call', () => {
    expect(checkCall(mod, 'p.doX', withGrant(true)).ok).toBe(true);
    consulted.length = 0;
    expect(checkCall(owner, 'p.doX', withGrant(false)).ok).toBe(true);
    expect(consulted).toEqual([]);
  });

  it('leaves overlays alone', () => {
    expect(checkCall(box, 'p.readX', withGrant(false)).ok).toBe(true);
  });
});
