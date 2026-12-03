/** The rows a value's inputs are set with (Balance: a viewer, a currency), and how they are stored. */
import { parseExpr, printExpr, type Literal, type PathExpr } from '@petalbot/flows';
import { useChoices, type ChoiceOption } from '../host.ts';
import {
  fitsType,
  typeLabel,
  type ValueGroup,
  type ValueInput,
  type ValueNode,
} from '../values/values.ts';
import { Select, type SelectOption } from './Input.tsx';
import styles from './ValuePicker.module.css';

function flatten(groups: readonly ValueGroup[]): ValueNode[] {
  const all: ValueNode[] = [];
  const walk = (nodes: readonly ValueNode[]) => {
    for (const node of nodes) {
      all.push(node);
      walk(node.children);
    }
  };
  for (const group of groups) walk(group.nodes);
  return all;
}

/** The value an input row holds: an expression, a choice's label, or '' (none, the default). */
export type Chosen = Readonly<Record<string, string>>;

/** The node's expression with the chosen inputs that differ from their start as arguments. */
export function withInputs(node: ValueNode, chosen: Chosen): string {
  const parsed = parseExpr(node.expr);
  if (!parsed.ok || parsed.expr.kind !== 'path') return node.expr;
  const args: Record<string, PathExpr | Literal> = { ...parsed.expr.args };
  for (const input of node.inputs ?? []) {
    const value = chosen[input.name] ?? '';
    if (value === '' || value === (input.initial ?? '')) continue;
    if (isChoice(input)) {
      args[input.name] = { kind: 'literal', value };
      continue;
    }
    // The candidate is an expression of its own: parsed, never split by hand.
    const picked = parseExpr(value);
    if (picked.ok && picked.expr.kind === 'path') {
      args[input.name] = { kind: 'path', path: picked.expr.path, args: {}, formats: [] };
    }
  }
  return printExpr({ ...parsed.expr, args });
}

/** The inputs as a value starts with them (`initial`, else none). */
export const startingInputs = (node: ValueNode): Chosen =>
  Object.fromEntries((node.inputs ?? []).map((input) => [input.name, input.initial ?? '']));

export const isChoice = (input: ValueInput): boolean =>
  input.type.kind === 'text' && input.type.choice !== undefined;

/** One input filled with a value of the flow (viewers, connections, ...). */
export function ValueInputRow({
  input,
  groups,
  display,
  value,
  onChange,
}: {
  readonly input: ValueInput;
  readonly groups: readonly ValueGroup[];
  readonly display: (expr: string) => string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  // By group (the select shows their labels); a path a shortcut stands for shows once, as the
  // shortcut.
  const all = groups.flatMap((group) =>
    flatten([group]).map((node) => ({ node, group: group.label })),
  );
  const shortened = new Set(all.flatMap(({ node }) => node.shortcutFor ?? []));
  const fitting = all.filter(
    ({ node }) =>
      node.inputs === undefined && fitsType(node.type, input.type) && !shortened.has(node.expr),
  );
  const candidates = fitting.map(({ node }) => node.expr);
  const options = fitting.map(({ node, group }) => ({
    value: node.expr,
    label: display(node.expr),
    group,
  }));
  if (input.initial !== undefined && !candidates.includes(input.initial)) {
    candidates.unshift(input.initial);
    options.unshift({ value: input.initial, label: display(input.initial), group: '' });
  }
  const empty = input.optional ? 'None' : `Pick a ${typeLabel(input.type)}`;
  if (candidates.length === 0 && !input.optional) {
    return (
      <div className={styles.inputRow}>
        <span>{input.label}</span>
        <span
          className={styles.muted}
        >{`This flow has no ${typeLabel(input.type)} to use here.`}</span>
      </div>
    );
  }
  return (
    <label className={styles.inputRow}>
      <span>{input.label}</span>
      <Select
        aria-label={input.label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        options={[
          { value: '', label: empty },
          ...options.map((option) =>
            option.group === '' ? { value: option.value, label: option.label } : option,
          ),
        ]}
      />
    </label>
  );
}

/**
 * A choice input's select: visible choices by value, and the stored choice as chosen, whether it is
 * stored by value or (older flows, typed text) by label. A hidden or unknown stored choice stays
 * shown so the select never claims a different one.
 */
export function choiceSelect(
  choices: readonly ChoiceOption[],
  value: string,
  empty: string,
): { readonly selected: string; readonly options: readonly SelectOption[] } {
  const stored = choices.find((choice) => choice.value === value || choice.label === value);
  const selected = stored?.value ?? value;
  const visible = choices.filter((choice) => choice.hidden !== true || choice === stored);
  const options: SelectOption[] = [
    { value: '', label: empty },
    ...visible.map((choice) => ({ value: choice.value, label: choice.label })),
  ];
  if (value !== '' && stored === undefined) options.push({ value, label: value });
  return { selected, options };
}

/** One input filled from a plugin's choices (currencies, counters): stored by the choice's value. */
export function ChoiceInputRow({
  input,
  value,
  onChange,
}: {
  readonly input: ValueInput;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const choices = useChoices(input.type.kind === 'text' ? input.type.choice : undefined);
  const empty = input.optional ? 'Default' : `Pick a ${input.label.toLowerCase()}`;
  const { selected, options } = choiceSelect(choices.data ?? [], value, empty);
  return (
    <label className={styles.inputRow}>
      <span>{input.label}</span>
      <Select
        aria-label={input.label}
        value={selected}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        options={options}
      />
    </label>
  );
}

/** The rows a source's arguments fill (inputs it doesn't set read as they start). */
export function chosenOf(node: ValueNode, source: string): Chosen {
  const parsed = parseExpr(source);
  const args = parsed.ok && parsed.expr.kind === 'path' ? parsed.expr.args : {};
  return Object.fromEntries(
    (node.inputs ?? []).map((input) => {
      const arg = args[input.name];
      if (arg === undefined) return [input.name, input.initial ?? ''];
      return [input.name, arg.kind === 'literal' ? String(arg.value) : printExpr(arg)];
    }),
  );
}

/** A source with new inputs, its fallback and formats kept. */
export function withInputsOn(source: string, node: ValueNode, chosen: Chosen): string {
  const parsed = parseExpr(source);
  const next = parseExpr(withInputs(node, chosen));
  if (!parsed.ok || parsed.expr.kind !== 'path' || !next.ok || next.expr.kind !== 'path') {
    return source;
  }
  return printExpr({ ...parsed.expr, args: next.expr.args });
}
