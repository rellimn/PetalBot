import { useState } from 'react';

export type SortDirection = 'asc' | 'desc';

/** The column a table is sorted by and its direction. */
export interface SortState<K extends string> {
  readonly key: K;
  readonly dir: SortDirection;
}

/**
 * A table's sort: `toggle(key)` sorts by a new column in its first direction (`first[key]`:
 * text `asc`, numbers and times `desc`) and reverses the active one. Not kept between visits.
 */
export function useSort<K extends string>(
  initial: SortState<K>,
  first: Readonly<Record<K, SortDirection>>,
  /** What the sort belongs to (e.g. the chosen variable): when it changes, `initial` applies again. */
  scope?: string,
): { readonly sort: SortState<K>; readonly toggle: (key: K) => void } {
  const [state, setState] = useState({ scope, sort: initial });
  // Adjusted during render (as React allows), so the old sort never shows for the new scope.
  if (state.scope !== scope) setState({ scope, sort: initial });
  const sort = state.scope === scope ? state.sort : initial;
  const toggle = (key: K) => {
    setState((current) => ({
      scope,
      sort:
        current.sort.key === key
          ? { key, dir: current.sort.dir === 'asc' ? 'desc' : 'asc' }
          : { key, dir: first[key] },
    }));
  };
  return { sort, toggle };
}

type SortValue = string | number | boolean | null | undefined;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Numbers before yes/no before text, so mixed columns group by kind. */
const rank = (value: string | number | boolean): number =>
  typeof value === 'number' ? 0 : typeof value === 'boolean' ? 1 : 2;

function compare(a: string | number | boolean, b: string | number | boolean): number {
  const kinds = rank(a) - rank(b);
  if (kinds !== 0) return kinds;
  if (typeof a === 'string' && typeof b === 'string') return collator.compare(a, b);
  return Number(a) - Number(b);
}

/**
 * Sorts a fully loaded list for a table (a new array; stable). Text sorts naturally and ignores
 * case ("Viewer2" before "Viewer10"), numbers numerically; missing values (`null`, `undefined`)
 * come last in both directions. Paged lists sort on the server instead.
 */
export function sortRows<T>(
  rows: readonly T[],
  value: (row: T) => SortValue,
  dir: SortDirection,
): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: value(row) }))
    .sort((a, b) => {
      const order =
        a.value === null || a.value === undefined
          ? b.value === null || b.value === undefined
            ? 0
            : 1
          : b.value === null || b.value === undefined
            ? -1
            : compare(a.value, b.value) * sign;
      return order === 0 ? a.index - b.index : order;
    })
    .map((entry) => entry.row);
}
