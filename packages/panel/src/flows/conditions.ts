import type { Check, Condition, FlowType, Operator, Setting } from '@petalbot/flows';

/** Where an item sits in a condition: `[1]` a top item, `[1, 0]` a check in group 1. */
export type ConditionPath = readonly number[];

export const OPERATOR_LABELS: Readonly<Record<Operator, string>> = {
  equals: 'equals',
  atLeast: 'is at least',
  atMost: 'is at most',
  greaterThan: 'is greater than',
  lessThan: 'is less than',
  contains: 'contains',
  startsWith: 'starts with',
  matches: 'matches',
  multipleOf: 'is a multiple of',
  isSet: 'is set',
  isTrue: 'is true',
};

export const isCheck = (item: Check | Condition): item is Check => 'op' in item;

/** `'1.0'` -> `[1, 0]`. */
export const parsePath = (text: string): ConditionPath =>
  text === '' ? [] : text.split('.').map(Number);

/** `[1, 0]` -> `'1.0'`. */
export const pathText = (path: ConditionPath): string => path.join('.');

export function itemAt(condition: Condition, path: ConditionPath): Check | Condition | undefined {
  let item: Check | Condition = condition;
  for (const index of path) {
    if (isCheck(item)) return undefined;
    const next: Check | Condition | undefined = item.items[index];
    if (next === undefined) return undefined;
    item = next;
  }
  return item;
}

/** Replaces (or with undefined removes) the item at `path`. */
export function setItemAt(
  condition: Condition,
  path: ConditionPath,
  item: Check | Condition | undefined,
): Condition {
  const [index, ...rest] = path;
  if (index === undefined) return item === undefined || isCheck(item) ? condition : item;
  const items = condition.items.flatMap((current, at) => {
    if (at !== index) return [current];
    if (rest.length === 0) return item === undefined ? [] : [item];
    return isCheck(current) ? [current] : [setItemAt(current, rest, item)];
  });
  return { ...condition, items };
}

/** A top-level check becomes a group of one. */
export function turnIntoGroup(condition: Condition, index: number): Condition {
  const item = condition.items[index];
  if (item === undefined || !isCheck(item)) return condition;
  return setItemAt(condition, [index], { match: 'all', not: false, items: [item] });
}

/** A group (at any depth) holds a group. */
export const hasNestedGroups = (group: Condition): boolean =>
  group.items.some((item) => !isCheck(item));

/**
 * Lifts the inner groups of the group at `path` (`[]` = the top) that use the same all/any and
 * have no Not into it, in place; other inner groups stay.
 */
export function flatten(condition: Condition, path: ConditionPath): Condition {
  const group = itemAt(condition, path);
  if (group === undefined || isCheck(group)) return condition;
  const items = group.items.flatMap((item) =>
    !isCheck(item) && item.match === group.match && !item.not ? item.items : [item],
  );
  const flat = { ...group, items };
  return path.length === 0 ? flat : setItemAt(condition, path, flat);
}

const TEXT: FlowType = { kind: 'text' };

/** The type the right side is checked against (as the checker does). */
export function rightType(op: Operator, left: FlowType | undefined): FlowType {
  if (op === 'contains' && left?.kind === 'list') return left.of;
  if (op === 'contains' || op === 'startsWith' || op === 'matches') return TEXT;
  if (left?.kind === 'number') return { kind: 'number', integer: false };
  return left ?? TEXT;
}

export const needsRight = (op: Operator): boolean => op !== 'isSet' && op !== 'isTrue';

/** Times read "is before" / "is after"; everything else as the operator says. */
export function operatorLabel(op: Operator, left: FlowType | undefined): string {
  if (left?.kind === 'time' && op === 'lessThan') return 'is before';
  if (left?.kind === 'time' && op === 'greaterThan') return 'is after';
  return OPERATOR_LABELS[op];
}

export function rightDefault(op: Operator, left: FlowType | undefined): Setting {
  if (op === 'matches') return { kind: 'fixed', value: '' };
  const type = rightType(op, left);
  if (type.kind === 'number') return { kind: 'fixed', value: 0 };
  if (type.kind === 'yesno') return { kind: 'fixed', value: true };
  if (type.kind === 'time') return { kind: 'value', expr: 'now', ifMissing: 'stop' };
  return { kind: 'text', template: '' };
}

/** A check whose value isn't picked yet: nothing is stored for it. */
export const newCheck = (): Check => ({
  left: { kind: 'fixed', value: '' },
  op: 'isSet',
  not: false,
});
