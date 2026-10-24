/**
 * Which mode applies. The checks mean what the same operators mean in flows (the core's
 * `evaluateCheck` and `sameValue` in packages/core/src/flows/checks.ts are the reference; a plugin
 * can't import the core, so the subset is repeated here).
 */
import type { Check, ComponentBody, Slot, SlotValues } from './schema.ts';

type Value = SlotValues[string];

function isSet(value: Value): boolean {
  return value !== undefined && value !== '';
}

/** Text compares case-insensitively. */
function sameValue(left: Value, right: Value): boolean {
  if (typeof left === 'string' && typeof right === 'string') {
    return left.toLowerCase() === right.toLowerCase();
  }
  if (typeof left === 'number' || typeof right === 'number') return Number(left) === Number(right);
  return left === right;
}

/** `Number(...)` of both sides, or undefined when either isn't a number. */
function numbers(left: Value, right: Value): readonly [number, number] | undefined {
  const a = Number(left);
  const b = Number(right);
  return Number.isNaN(a) || Number.isNaN(b) ? undefined : [a, b];
}

const valueOf = (slots: readonly Slot[], values: SlotValues, id: string): Value => {
  const slot = slots.find((candidate) => candidate.id === id);
  return slot === undefined ? undefined : values[slot.name];
};

/** One check; a check on a slot the component doesn't have is false. */
export function evaluateCheck(check: Check, slots: readonly Slot[], values: SlotValues): boolean {
  const left = valueOf(slots, values, check.slot);
  if (check.op === 'isSet') return isSet(left);
  if (!isSet(left)) return false;
  const side = check.right;
  const right =
    side === undefined
      ? undefined
      : 'slot' in side
        ? valueOf(slots, values, side.slot)
        : side.value;
  const text = (value: Value) => String(value).toLowerCase();
  const pair = numbers(left, right);
  switch (check.op) {
    case 'equals':
      return sameValue(left, right);
    case 'atLeast':
      return pair !== undefined && pair[0] >= pair[1];
    case 'atMost':
      return pair !== undefined && pair[0] <= pair[1];
    case 'greaterThan':
      return pair !== undefined && pair[0] > pair[1];
    case 'lessThan':
      return pair !== undefined && pair[0] < pair[1];
    case 'contains':
      return right !== undefined && text(left).includes(text(right));
    case 'startsWith':
      return right !== undefined && text(left).startsWith(text(right));
    case 'multipleOf':
      return pair !== undefined && pair[1] !== 0 && pair[0] % pair[1] === 0;
  }
}

/**
 * The mode that applies: a held mode the component has (names match without case), else the
 * first mode (in order) whose checks all hold, else the default mode.
 */
export function activeMode(
  component: ComponentBody,
  values: SlotValues,
  held: string | null,
): string {
  const { modes, slots } = component;
  const wanted = held?.toLowerCase();
  const heldMode = modes.find((mode) => mode.name.toLowerCase() === wanted);
  if (heldMode !== undefined) return heldMode.name;
  const matching = modes.find(
    (mode) =>
      mode.when.length > 0 && mode.when.every((check) => evaluateCheck(check, slots, values)),
  );
  return matching?.name ?? component.defaultMode;
}
