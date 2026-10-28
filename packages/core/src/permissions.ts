import type { PermissionDef, Role } from '@petalbot/sdk';
import type { ContractRegistry } from './contract-registry.ts';
import { splitName } from './names.ts';
import type { PermissionStore } from './storage/permission-store.ts';

/** A declared permission of a running plugin, with what mods currently get. */
export interface PermissionView {
  readonly name: string;
  readonly plugin: string;
  readonly key: string;
  readonly def: PermissionDef;
  readonly mods: boolean;
}

/**
 * Answers "may this role do that" from the running contracts and the stored grants. Owners always
 * may; mods may what a running plugin declares and an owner didn't turn off (dangerous
 * permissions start off); nobody else may. Grants of stopped plugins stay stored.
 */
export class Permissions {
  readonly #contracts: ContractRegistry;
  readonly #store: PermissionStore;
  readonly #listeners = new Set<(name: string) => void>();

  constructor(contracts: ContractRegistry, store: PermissionStore) {
    this.#contracts = contracts;
    this.#store = store;
  }

  allows(role: Role | undefined, name: string): boolean {
    if (role === 'owner') return true;
    if (role !== 'mod') return false;
    const def = this.#def(name);
    return def !== undefined && this.#mods(name, def);
  }

  mayUse(
    role: Role | undefined,
    item: { readonly modsMayUse: boolean; readonly permission: string },
  ): boolean {
    return this.allows(role, item.permission) || (role === 'mod' && item.modsMayUse);
  }

  list(): PermissionView[] {
    const contracts = this.#contracts
      .all()
      .sort((a, b) => (a.id === 'core' ? -1 : b.id === 'core' ? 1 : a.id.localeCompare(b.id)));
    return contracts.flatMap((contract) =>
      Object.entries(contract.permissions ?? {}).map(([key, def]) => {
        const name = `${contract.id}.${key}`;
        return { name, plugin: contract.id, key, def, mods: this.#mods(name, def) };
      }),
    );
  }

  setMods(name: string, mods: boolean): void {
    if (this.#def(name) === undefined) throw new Error(`Unknown permission "${name}"`);
    this.#store.set(name, mods);
    for (const listener of this.#listeners) listener(name);
  }

  onChange(listener: (name: string) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** The declaration of `name`, if a running plugin declares it. */
  def(name: string): PermissionDef | undefined {
    return this.#def(name);
  }

  #def(name: string): PermissionDef | undefined {
    const parts = splitName(name);
    if (!parts) return undefined;
    const permissions = this.#contracts.get(parts[0])?.permissions ?? {};
    return Object.hasOwn(permissions, parts[1]) ? permissions[parts[1]] : undefined;
  }

  #mods(name: string, def: PermissionDef): boolean {
    return this.#store.get(name) ?? def.dangerous !== true;
  }
}
