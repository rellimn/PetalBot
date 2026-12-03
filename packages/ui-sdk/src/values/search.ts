import { fitsType, nodeLabel, type Fits, type ValueGroup, type ValueNode } from './values.ts';

/** Whether every word of the query appears in one of the texts (ignoring case). */
export function matchesQuery(query: string, texts: readonly (string | undefined)[]): boolean {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length === 0) return true;
  const haystack = texts
    .filter((text) => text !== undefined)
    .join('\n')
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** A node with where it sits: its group and the labels of its parents inside the group. */
export interface PlacedNode {
  readonly node: ValueNode;
  readonly group: ValueGroup;
  /** Labels from the group's top node down to this one. */
  readonly trail: readonly string[];
}

function place(groups: readonly ValueGroup[]): PlacedNode[] {
  const all: PlacedNode[] = [];
  const walk = (group: ValueGroup, nodes: readonly ValueNode[], above: readonly string[]) => {
    for (const node of nodes) {
      const trail = [...above, nodeLabel(node)];
      all.push({ node, group, trail });
      walk(group, node.children, trail);
    }
  };
  for (const group of groups) walk(group, group.nodes, []);
  return all;
}

/** Values that fit and match the query, in tree order. */
export function searchValues(
  groups: readonly ValueGroup[],
  fits: Fits,
  query: string,
): PlacedNode[] {
  return place(groups).filter(
    (placed) =>
      fitsType(placed.node.type, fits) &&
      matchesQuery(query, [placed.trail.join(' '), placed.node.description, placed.group.label]),
  );
}

/** How a picked value reads: the group's crumb, then the labels down to it. */
export function breadcrumb(groups: readonly ValueGroup[], expr: string): string[] | undefined {
  const found = place(groups).find((placed) => placed.node.expr === expr);
  if (found === undefined) return undefined;
  return found.group.crumb === undefined ? [...found.trail] : [found.group.crumb, ...found.trail];
}

/** A row's id: its group's place and its value (two groups may offer the same value). */
const rowId = (group: number, expr: string): string => `${String(group)}:${expr}`;

/** One row of the picker's list. */
export type PickerRow =
  | { readonly kind: 'heading'; readonly id: string; readonly group: ValueGroup }
  | {
      readonly kind: 'value';
      readonly id: string;
      readonly placed: PlacedNode;
      /** Nesting depth inside the group (0 = top). */
      readonly depth: number;
      /** It fits the field: picking it inserts it. Otherwise it only leads to fields that do. */
      readonly fits: boolean;
      readonly expandable: boolean;
      readonly expanded: boolean;
    };

/**
 * The rows the picker shows: without a query, group headings and the tree with `expanded` nodes
 * open; with one, the matching values flat (no headings). Only the value rows can be highlighted.
 * `groups` must already be filtered to what fits (`filterTree`).
 */
export function visibleRows(
  groups: readonly ValueGroup[],
  fits: Fits,
  query: string,
  expanded: ReadonlySet<string>,
): PickerRow[] {
  if (query.trim() !== '') {
    return searchValues(groups, fits, query).map((placed) => ({
      kind: 'value',
      id: rowId(groups.indexOf(placed.group), placed.node.expr),
      placed,
      depth: 0,
      fits: true,
      expandable: false,
      expanded: false,
    }));
  }
  const rows: PickerRow[] = [];
  const walk = (
    index: number,
    group: ValueGroup,
    nodes: readonly ValueNode[],
    above: readonly string[],
    depth: number,
  ) => {
    for (const node of nodes) {
      const trail = [...above, nodeLabel(node)];
      const expandable = node.children.length > 0;
      const id = rowId(index, node.expr);
      const open = expandable && expanded.has(id);
      rows.push({
        kind: 'value',
        id,
        placed: { node, group, trail },
        depth,
        fits: fitsType(node.type, fits),
        expandable,
        expanded: open,
      });
      if (open) walk(index, group, node.children, trail, depth + 1);
    }
  };
  for (const [index, group] of groups.entries()) {
    rows.push({ kind: 'heading', id: `group:${String(index)}`, group });
    walk(index, group, group.nodes, [], 0);
  }
  return rows;
}

/**
 * The id `delta` rows away from `current` (the first when `current` isn't among them), stopping
 * at either end; undefined when there are no ids.
 */
export function moveHighlight(
  ids: readonly string[],
  current: string | undefined,
  delta: number,
): string | undefined {
  if (ids.length === 0) return undefined;
  const at = current === undefined ? -1 : ids.indexOf(current);
  if (at === -1) return ids[0];
  return ids[Math.min(ids.length - 1, Math.max(0, at + delta))];
}
