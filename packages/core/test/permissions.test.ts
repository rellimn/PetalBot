import { describe, expect, it, vi } from 'vitest';
import type { ContractShape } from '@petalbot/sdk';
import { ContractRegistry } from '../src/contract-registry.ts';
import { Permissions } from '../src/permissions.ts';
import { openDatabase } from '../src/storage/database.ts';
import { PermissionStore } from '../src/storage/permission-store.ts';

const contract = (id: string, permissions: ContractShape['permissions'] = {}): ContractShape => ({
  id,
  version: '1.0.0',
  permissions,
});
const p = contract('p', {
  editX: { label: 'Edit X', description: 'X.' },
  wipeX: { label: 'Wipe X', description: 'Gone for good.', dangerous: true },
});

function setup(...contracts: ContractShape[]) {
  const registry = new ContractRegistry();
  const store = new PermissionStore(openDatabase(':memory:'));
  const unregister = contracts.map((c) => registry.register(c));
  return { registry, store, permissions: new Permissions(registry, store), unregister };
}

describe('Permissions', () => {
  it('lets owners do everything', () => {
    const { permissions } = setup(p);
    expect(permissions.allows('owner', 'p.anything')).toBe(true);
  });

  it('denies mods undeclared permissions and callers without a role', () => {
    const { permissions } = setup(p);
    expect(permissions.allows('mod', 'p.nope')).toBe(false);
    expect(permissions.allows('mod', 'q.editX')).toBe(false);
    expect(permissions.allows(undefined, 'p.editX')).toBe(false);
  });

  it('grants normal permissions and withholds dangerous ones by default', () => {
    const { permissions } = setup(p);
    expect(permissions.allows('mod', 'p.editX')).toBe(true);
    expect(permissions.allows('mod', 'p.wipeX')).toBe(false);
  });

  it('follows a stored grant', () => {
    const { permissions } = setup(p);
    permissions.setMods('p.editX', false);
    permissions.setMods('p.wipeX', true);
    expect(permissions.allows('mod', 'p.editX')).toBe(false);
    expect(permissions.allows('mod', 'p.wipeX')).toBe(true);
  });

  it("keeps a stopped plugin's grant for when it comes back", () => {
    const { registry, permissions, unregister } = setup(p);
    permissions.setMods('p.editX', false);
    unregister[0]?.();
    expect(permissions.list().map((view) => view.name)).toEqual([]);
    expect(permissions.allows('mod', 'p.editX')).toBe(false);
    registry.register(p);
    expect(permissions.allows('mod', 'p.editX')).toBe(false);
    expect(permissions.list().find((view) => view.name === 'p.editX')?.mods).toBe(false);
  });

  it('refuses to store an undeclared permission', () => {
    const { permissions } = setup(p);
    expect(() => {
      permissions.setMods('p.nope', true);
    }).toThrow(/Unknown permission "p.nope"/);
  });

  it('lets owners and mods with the edit permission or the item switch use an item', () => {
    const { permissions } = setup(p);
    const item = (modsMayUse: boolean) => ({ modsMayUse, permission: 'p.editX' });
    expect(permissions.mayUse('mod', item(false))).toBe(true);
    permissions.setMods('p.editX', false);
    expect(permissions.mayUse('mod', item(true))).toBe(true);
    expect(permissions.mayUse('mod', item(false))).toBe(false);
    expect(permissions.mayUse('owner', item(false))).toBe(true);
    expect(permissions.mayUse(undefined, item(true))).toBe(false);
  });

  it('lists the core first, then plugins by id, keys in declaration order', () => {
    const { permissions } = setup(
      contract('b', { one: { label: 'One', description: '1.' } }),
      contract('core', { editFlows: { label: 'Edit flows', description: 'F.', group: 'Flows' } }),
      p,
    );
    permissions.setMods('p.editX', false);
    expect(permissions.list()).toEqual([
      {
        name: 'core.editFlows',
        plugin: 'core',
        key: 'editFlows',
        def: { label: 'Edit flows', description: 'F.', group: 'Flows' },
        mods: true,
      },
      expect.objectContaining({ name: 'b.one', mods: true }),
      expect.objectContaining({ name: 'p.editX', mods: false }),
      expect.objectContaining({ name: 'p.wipeX', mods: false }),
    ]);
  });

  it('tells listeners which permission changed', () => {
    const { permissions } = setup(p);
    const listener = vi.fn();
    const stop = permissions.onChange(listener);
    permissions.setMods('p.editX', false);
    stop();
    permissions.setMods('p.editX', true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('p.editX');
  });
});
