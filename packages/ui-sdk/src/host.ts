/**
 * Host-only APIs for the panel itself (`@petalbot/ui-sdk/host`). Not part of the plugin API:
 * the entry isn't in the import map, so plugin bundles can't share it.
 */
import type { UseQueryResult } from '@tanstack/react-query';
import type { ClientError } from './client/errors.ts';
import { useDeclaredQueries, useDeclaredQuery } from './client/plugin-client.ts';

export { useLeaveConfirmation } from './components/UnsavedChanges.tsx';
export { PageActionsSlot } from './components/PageActions.tsx';
export { SecretRow } from './components/CredentialRows.tsx';

/** One value a `choice()` field may take, as its RPC lists it. */
export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
  /** Not offered in pickers; kept so stored values still show their label. */
  readonly hidden?: boolean;
}

/** The options a picker offers: hidden ones only when one is the current value. */
export function offeredChoices(
  options: readonly ChoiceOption[],
  current: string,
): { value: string; label: string }[] {
  return options
    .filter((option) => option.hidden !== true || option.value === current)
    .map(({ value, label }) => ({ value, label }));
}

/**
 * The choices a `choice()` field's RPC lists, for generated forms and widget titles. Live with
 * the owner's client definition once its panel bundle is loaded; a plain query for a plugin
 * without a panel. `rpc` must come from `choice()` metadata: the contract checks guarantee that
 * it names a query. `undefined` (no choice field) sends nothing; hooks can't be conditional.
 */
export function useChoices(
  rpc: string | undefined,
): UseQueryResult<readonly ChoiceOption[], ClientError> {
  return useDeclaredQuery(rpc ?? '', undefined, { enabled: rpc !== undefined }) as UseQueryResult<
    readonly ChoiceOption[],
    ClientError
  >;
}

/** The options of several choice lists (by choice RPC); lists still loading are left out. */
export function useChoiceLists(
  rpcs: readonly string[],
): ReadonlyMap<string, readonly ChoiceOption[]> {
  const results = useDeclaredQueries(rpcs);
  const lists = new Map<string, readonly ChoiceOption[]>();
  rpcs.forEach((rpc, index) => {
    const data = results[index];
    if (Array.isArray(data)) lists.set(rpc, data as readonly ChoiceOption[]);
  });
  return lists;
}
