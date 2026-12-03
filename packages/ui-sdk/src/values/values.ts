/**
 * The value tree a picker offers: groups of typed values, each with the fields inside it.
 * Pages build the groups (the flow editor from a flow, the markup editor from slots).
 */
import { assignable, expressionsOf, parseTemplate, type FlowType } from '@petalbot/flows';

/** A value a field can use, with the fields inside it. */
export interface ValueNode {
  /** The stored expression (`steps.#<id>.x`, `vars.#<id>`). */
  readonly expr: string;
  /** The last segment; the row text when there is no `label`. */
  readonly key: string;
  readonly type: FlowType;
  /** This value may be missing (the field itself, not its parents). */
  readonly optional: boolean;
  readonly children: readonly ValueNode[];
  /** Shown instead of the type label (a trigger's root shows the trigger). */
  readonly typeName?: string;
  /** Shown before the type, e.g. 'per viewer'. */
  readonly typeNote?: string;
  /** What the value needs (Balance: a viewer, a currency): picking it asks for these first. */
  readonly inputs?: readonly ValueInput[];
  /** The readable name the picker and pills show ("Display name"); the key when unset. */
  readonly label?: string;
  /** One or two sentences about the value, shown with its path. */
  readonly description?: string;
  /** This node is a shortcut for that expression (`user` for `message.user`). */
  readonly shortcutFor?: string;
}

/** An input a value needs, as the picker's input step asks for it. */
export interface ValueInput {
  readonly name: string;
  readonly label: string;
  readonly type: FlowType;
  readonly optional: boolean;
  /** What the row starts with when it can be guessed (`user`), as an expression. */
  readonly initial?: string;
}

export interface ValueGroup {
  readonly label: string;
  readonly nodes: readonly ValueNode[];
  /** The first part of a picked value's name ("Chat message > User"); none when unset. */
  readonly crumb?: string;
  /** Shown muted after the heading ("trigger"). */
  readonly hint?: string;
}

/** The row text of a node. */
export const nodeLabel = (node: ValueNode): string => node.label ?? node.key;

/** Whether a value of `type` fits: a type to assign to, or a test. */
export type Fits = FlowType | ((type: FlowType) => boolean);

export const fitsType = (type: FlowType, fits: Fits): boolean =>
  typeof fits === 'function' ? fits(type) : assignable(type, fits);

/** Only values that fit, with the parents that lead to them. */
export function filterTree(groups: readonly ValueGroup[], fits: Fits): ValueGroup[] {
  const keep = (nodes: readonly ValueNode[]): ValueNode[] =>
    nodes.flatMap((node) => {
      const children = keep(node.children);
      if (children.length === 0 && !fitsType(node.type, fits)) return [];
      return [{ ...node, children }];
    });
  return groups.flatMap((group) => {
    const nodes = keep(group.nodes);
    return nodes.length === 0 ? [] : [{ ...group, nodes }];
  });
}

/** How a type reads in the picker and the side panel. */
export function typeLabel(type: FlowType, optional = false): string {
  const label = ((): string => {
    switch (type.kind) {
      case 'text':
        return 'text';
      case 'number':
        return type.integer ? 'whole number' : 'number';
      case 'yesno':
        return 'yes/no';
      case 'viewer':
        return 'viewer';
      case 'connection':
        return 'connection';
      case 'target':
        return 'channel';
      case 'time':
        return 'time';
      case 'list':
        return `list of ${typeLabel(type.of)}`;
      case 'object':
        return 'object';
      case 'unsupported':
        return 'unsupported';
    }
  })();
  return optional ? `${label}, optional` : label;
}

/** Every expression the groups offer, nested fields included. */
function offered(groups: readonly ValueGroup[]): Set<string> {
  const found = new Set<string>();
  const visit = (node: ValueNode): void => {
    found.add(node.expr);
    for (const child of node.children) visit(child);
  };
  for (const group of groups) for (const node of group.nodes) visit(node);
  return found;
}

/**
 * The values a template uses that the groups don't offer (`{minimum}` where only `min` exists),
 * once each, in order. Functions like `{random 1 6}` aren't values; text that doesn't parse has
 * none.
 */
export function unknownValues(template: string, groups: readonly ValueGroup[]): string[] {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return [];
  const known = offered(groups);
  const unknown = new Set<string>();
  for (const expr of expressionsOf(parsed.template)) {
    if (expr.kind !== 'path') continue;
    const path = expr.path.join('.');
    if (!known.has(path)) unknown.add(path);
  }
  return [...unknown];
}

/** The node whose `expr` is `expr`, depth-first through the groups. */
export function findNode(groups: readonly ValueGroup[], expr: string): ValueNode | undefined {
  const search = (nodes: readonly ValueNode[]): ValueNode | undefined => {
    for (const node of nodes) {
      if (node.expr === expr) return node;
      const inner = search(node.children);
      if (inner !== undefined) return inner;
    }
    return undefined;
  };
  for (const group of groups) {
    const found = search(group.nodes);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Values made up on the spot, offered last in text fields: a random number and a random pick. */
export const FUNCTION_VALUES: ValueGroup = {
  label: 'Functions',
  nodes: [
    {
      expr: 'random 1 10',
      key: 'random',
      label: 'Random number',
      description: 'A whole number in a range, new each time the text is sent.',
      type: { kind: 'number', integer: true },
      optional: false,
      children: [],
    },
    {
      expr: "pick 'one' 'two' 'three'",
      key: 'pick',
      label: 'Pick one',
      description: 'One of several texts, picked anew each time the text is sent.',
      type: { kind: 'text' },
      optional: false,
      children: [],
    },
  ],
};
