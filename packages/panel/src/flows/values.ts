import {
  defaultExpr,
  fieldsOfType,
  humanize,
  parseExpr,
  parseTemplate,
  paramType,
  printExpr,
  rootsOf,
  rootsOfTrigger,
  TRIGGER_ROOT,
  variableType,
  walkBlocks,
  type Block,
  type Catalog,
  type CatalogTrigger,
  type Expr,
  type Flow,
  type FlowContext,
  type FlowField,
  type FlowType,
  type Roots,
  type Setting,
  type Trigger,
  type Variable,
} from '@petalbot/flows';
import {
  baseExpr,
  onlyValue,
  textRanges,
  type ValueGroup,
  type ValueInput,
  type ValueNode,
} from '@petalbot/ui-sdk';
import { GROUP_LABELS, GROUP_ORDER, pluginLabel } from '../shell/navigation.ts';
import type { FlowList } from './api.ts';
import { enclosingLoops, findBlock, stepsBefore } from './blocks.ts';

/** A plugin as the flow editor names it: its catalog name, else the id capitalized. */
export function pluginName(catalog: Catalog, id: string): string {
  return catalog.plugins.find((plugin) => plugin.id === id)?.name ?? pluginLabel(id);
}

/** What starts a flow, as the list and the trigger petal show it. */
export function triggerLabel(
  trigger: Trigger | undefined,
  catalog: Catalog | undefined,
  variables: readonly Pick<Variable, 'id' | 'name'>[],
): string {
  if (trigger === undefined) return 'Inputs';
  switch (trigger.type) {
    case 'event':
      return catalog?.triggers.find((t) => t.id === trigger.event)?.label ?? trigger.event;
    case 'schedule':
      return `Every ${String(trigger.everyMinutes)} min${trigger.onlyWhileLive ? ', while live' : ''}`;
    case 'manual':
      return 'Manually';
    case 'variable': {
      const name = variables.find((v) => v.id === trigger.variable)?.name ?? 'unknown variable';
      return `vars.${name} changed`;
    }
  }
}

/** A flow's triggers as one label: "Raid, or Chat message"; with `limit`, then "+N". */
export function triggersLabel(
  triggers: readonly Trigger[],
  catalog: Catalog | undefined,
  variables: readonly Pick<Variable, 'id' | 'name'>[],
  limit?: number,
): string {
  const labels = triggers.map((trigger) => triggerLabel(trigger, catalog, variables));
  if (limit === undefined || labels.length <= limit) return labels.join(', or ');
  return `${labels.slice(0, limit).join(', or ')} +${String(labels.length - limit)}`;
}

/**
 * What the checker needs to know besides the flow: the catalog, the subflows (their inputs and
 * outputs, as the list has them), the variables and the choice lists flow values use.
 */
export function contextOf(
  catalog: Catalog,
  list: FlowList,
  choices?: FlowContext['choices'],
): FlowContext {
  return {
    ...(choices === undefined ? {} : { choices }),
    catalog,
    flows: list.flows
      .filter((row) => row.kind === 'subflow')
      .map((row) => ({
        schemaVersion: 2,
        id: row.id,
        kind: 'subflow',
        triggers: [],
        name: row.name,
        inputs: [...row.inputs],
        outputs: [...row.outputs],
        oneAtATime: false,
        blocks: [],
      })),
    variables: list.variables,
  };
}

type NodeExtra = Pick<
  ValueNode,
  'typeName' | 'typeNote' | 'inputs' | 'label' | 'shortcutFor' | 'description'
>;

function nodeOf(
  expr: string,
  key: string,
  type: FlowType,
  optional: boolean,
  extra: NodeExtra = {},
): ValueNode {
  // Lists are leaves: For each takes the whole list.
  const fields = type.kind === 'list' ? {} : usableFields(type);
  return {
    expr,
    key,
    type,
    optional,
    label: extra.label ?? humanize(key),
    // Fields of a value with inputs need the same inputs (`currency.balance.balance viewer=...`).
    children: Object.entries(fields).map(([name, field]) =>
      nodeOf(`${expr}.${name}`, name, field.type, field.optional, {
        ...fieldExtra(field),
        ...(extra.inputs === undefined ? {} : { inputs: extra.inputs }),
      }),
    ),
    ...extra,
  };
}

/** The fields of a type flows can use (a result's `ok: true` can't be used). */
function usableFields(type: FlowType): Record<string, FlowField> {
  return Object.fromEntries(
    Object.entries(fieldsOfType(type)).filter(([, field]) => field.type.kind !== 'unsupported'),
  );
}

/** A field's label and description, as a node shows them. */
const fieldExtra = (field: FlowField): NodeExtra => ({
  label: field.label,
  ...(field.description === undefined ? {} : { description: field.description }),
});

/** The paths the shortcuts `user` and `connection` stand for in this flow (one trigger only). */
function shortcutTargets(flow: Flow, context: FlowContext): Map<string, string> {
  const roots = rootsOf(flow, context);
  const targets = new Map<string, string>();
  const payload = roots.payload;
  if (payload === undefined || flow.triggers.length !== 1) return targets;
  const fields = fieldsOfType(payload.type);
  if (roots.types.has('user') && fields.user?.type.kind === 'viewer') {
    targets.set('user', `${payload.root}.user`);
  }
  const source = fields.source;
  if (roots.types.has('connection') && source && fieldsOfType(source.type).connection) {
    targets.set('connection', `${payload.root}.source.connection`);
  }
  return targets;
}

/** The shortcut for a path that has one (`message.user` -> `user`), else the path. */
export function shortcutFor(expr: string, flow: Flow, context: FlowContext): string {
  for (const [shortcut, target] of shortcutTargets(flow, context)) {
    if (target === expr) return shortcut;
  }
  return expr;
}

/**
 * A template whose values read through their shortcuts (`{message.user.displayName}` ->
 * `{user.displayName}`), so pills find them in the value tree. For showing only; never stored.
 */
export function readableTemplate(template: string, flow: Flow, context: FlowContext): string {
  const targets = [...shortcutTargets(flow, context)];
  if (targets.length === 0) return template;
  let out = '';
  let at = 0;
  for (const range of textRanges(template)) {
    if (range.kind !== 'value') continue;
    const base = baseExpr(range.source);
    const found =
      base === undefined
        ? undefined
        : targets.find(([, target]) => base === target || base.startsWith(`${target}.`));
    if (base === undefined || found === undefined || !range.source.startsWith(base)) continue;
    const [shortcut, target] = found;
    out += `${template.slice(at, range.from)}{${shortcut}${range.source.slice(target.length)}}`;
    at = range.to;
  }
  return out + template.slice(at);
}

/** Outputs a block gives the blocks after it. */
function outputsOf(block: Block, context: FlowContext): Readonly<Record<string, FlowField>> {
  if (block.type === 'step') {
    return (
      context.catalog.steps.find(
        (s) => s.plugin === block.call.plugin && s.member === block.call.member,
      )?.outputs ?? {}
    );
  }
  if (block.type === 'runSubflow') {
    const subflow = context.flows.find((f) => f.id === block.subflow);
    return Object.fromEntries(
      (subflow?.outputs ?? []).map((param) => [
        param.name,
        { type: paramType(param.type), optional: false, label: param.label ?? param.name },
      ]),
    );
  }
  return {};
}

const INDEX: FlowField = {
  type: { kind: 'number', integer: true, min: 0 },
  optional: false,
  label: 'Index',
};

/** What a loop gives its body: `item` (For each) and `index`. */
function loopFields(
  loop: Block,
  flow: Flow,
  context: FlowContext,
): Readonly<Record<string, FlowField>> {
  if (loop.type !== 'forEach') return { index: INDEX };
  const listType = settingType(loop.list, flow, context, loop.id);
  const item: FlowType =
    listType?.kind === 'list' ? listType.of : { kind: 'unsupported', why: 'not a list' };
  return { item: { type: item, optional: false, label: 'Item' }, index: INDEX };
}

/** The type of a setting where block `blockId` sits, as far as the tree knows it. */
export function settingType(
  setting: Setting,
  flow: Flow,
  context: FlowContext,
  blockId: string | undefined,
  tree?: readonly ValueGroup[],
): FlowType | undefined {
  if (setting.kind === 'text') return { kind: 'text' };
  if (setting.kind === 'fixed') {
    const value = setting.value;
    if (Array.isArray(value)) {
      const first: unknown = value[0];
      return {
        kind: 'list',
        of:
          typeof first === 'number'
            ? { kind: 'number', integer: false }
            : typeof first === 'boolean'
              ? { kind: 'yesno' }
              : { kind: 'text' },
      };
    }
    return undefined;
  }
  const parsed = parseExpr(setting.expr);
  if (parsed.ok && parsed.expr.kind === 'call' && parsed.expr.fn === 'now')
    return parsed.expr.formats.length > 0 ? { kind: 'text' } : { kind: 'time' };
  if (!parsed.ok || parsed.expr.kind !== 'path') return undefined;
  const path = parsed.expr.path.join('.');
  return findNode(tree ?? valueTree(flow, context, blockId), path)?.type;
}

function findNode(groups: readonly ValueGroup[], expr: string): ValueNode | undefined {
  // Every node is visited: a shortcut sits inside a parent whose path it doesn't start with
  // (`connection` under `message.source`).
  const walk = (nodes: readonly ValueNode[], wanted: string): ValueNode | undefined => {
    for (const node of nodes) {
      if (node.expr === wanted) return node;
      const inner = walk(node.children, wanted);
      if (inner) return inner;
    }
    return undefined;
  };
  const search = (wanted: string): ValueNode | undefined => {
    for (const group of groups) {
      const found = walk(group.nodes, wanted);
      if (found) return found;
    }
    return undefined;
  };
  const found = search(expr);
  if (found) return found;
  // A shortcut and the path it stands for name the same value (`user.login`, `message.user.login`).
  const swap = (from: string, to: string): string | undefined =>
    expr === from || expr.startsWith(`${from}.`) ? to + expr.slice(from.length) : undefined;
  for (const node of shortcutNodes(groups)) {
    const target = node.shortcutFor;
    if (target === undefined) continue;
    const other = swap(node.expr, target) ?? swap(target, node.expr);
    const inner = other === undefined ? undefined : search(other);
    if (inner) return inner;
  }
  return undefined;
}

/** The nodes that stand for another path (`user` for `message.user`). */
function shortcutNodes(groups: readonly ValueGroup[]): ValueNode[] {
  const found: ValueNode[] = [];
  const visit = (node: ValueNode): void => {
    if (node.shortcutFor !== undefined) found.push(node);
    for (const child of node.children) visit(child);
  };
  for (const group of groups) for (const node of group.nodes) visit(node);
  return found;
}

/** Reading order of every block, for sorting. */
function orderOf(blocks: readonly Block[]): Map<string, number> {
  const order = new Map<string, number>();
  walkBlocks(blocks, (block) => order.set(block.id, order.size));
  return order;
}

/**
 * What a field of block `blockId` can use, grouped by task: the trigger (Inputs in subflows; Any
 * Trigger and one group per trigger with several), earlier steps, variables, plugin values by
 * sidebar group, time.
 */
export function valueTree(
  flow: Flow,
  context: FlowContext,
  blockId: string | undefined,
): ValueGroup[] {
  const roots = rootsOf(flow, context);
  const groups: ValueGroup[] = [];

  if (flow.kind === 'subflow') {
    if (flow.inputs.length > 0) {
      groups.push({
        label: 'Inputs',
        crumb: 'Inputs',
        nodes: flow.inputs.map((param) =>
          nodeOf(param.name, param.name, paramType(param.type), false, {
            label: param.label ?? humanize(param.name),
          }),
        ),
      });
    }
  } else if (flow.triggers.length === 1) {
    const [trigger] = flow.triggers;
    const group = trigger && triggerGroup(trigger, context, roots, 'one');
    if (group) groups.push(group);
  } else if (flow.triggers.length > 1) {
    const shared = SHORTCUTS.flatMap((name) => {
      const type = roots.types.get(name);
      return type === undefined ? [] : [nodeOf(name, name, type, roots.optional.has(name))];
    });
    const which = roots.types.get(TRIGGER_ROOT);
    const fields = which === undefined ? {} : fieldsOfType(which);
    // Which trigger fired: its kind, and its place in the list (two schedules share a kind).
    const about = [
      ['event', 'Which trigger', 'The kind of trigger that started the run.'],
      [
        'entry',
        'Trigger number',
        "Which of this flow's triggers started the run: 1 for the first, 2 for the second, ...",
      ],
    ] as const;
    const any: ValueGroup = {
      label: 'Any Trigger',
      crumb: 'Trigger',
      nodes: [
        ...shared,
        ...about.flatMap(([name, label, description]) => {
          const field = fields[name];
          return field === undefined
            ? []
            : [nodeOf(`${TRIGGER_ROOT}.${name}`, name, field.type, false, { label, description })];
        }),
      ],
    };
    groups.push(any);
    // A value two triggers both give (`change` of two variable triggers) is offered once.
    const offered = new Set(any.nodes.map((node) => node.expr));
    const seen = new Set<string>();
    for (const trigger of flow.triggers) {
      const group = triggerGroup(trigger, context, roots, 'several');
      if (group === undefined || seen.has(group.label)) continue;
      seen.add(group.label);
      const nodes = group.nodes.filter((node) => !offered.has(node.expr));
      for (const node of nodes) offered.add(node.expr);
      if (nodes.length > 0) groups.push({ ...group, nodes });
    }
  }

  if (blockId !== undefined) {
    const order = orderOf(flow.blocks);
    const earlier = [
      ...stepsBefore(flow.blocks, blockId),
      ...enclosingLoops(flow.blocks, blockId),
    ].toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const nodes = earlier.flatMap((block) => {
      const fields =
        block.type === 'forEach' || block.type === 'repeat'
          ? enclosingLoops(flow.blocks, blockId).includes(block)
            ? loopFields(block, flow, context)
            : {}
          : outputsOf(block, context);
      if (Object.keys(fields).length === 0) return [];
      return [
        nodeOf(`steps.#${block.id}`, block.name, { kind: 'object', fields }, false, {
          label: block.name,
        }),
      ];
    });
    if (nodes.length > 0) groups.push({ label: 'Earlier Steps', nodes });
  }

  /** An input as the picker's input step asks for it, starting on its default. */
  const inputOf = (name: string, field: FlowField): ValueInput => {
    const initial = defaultExpr(field.type, roots);
    return {
      name,
      label: field.label,
      type: field.type,
      optional: field.optional,
      ...(initial === undefined ? {} : { initial }),
    };
  };

  const variables = context.variables;
  if (variables.length > 0) {
    const viewer = inputOf('viewer', {
      type: { kind: 'viewer' },
      optional: false,
      label: 'Viewer',
    });
    groups.push({
      label: 'Variables',
      crumb: 'Variables',
      nodes: variables.map((variable) =>
        nodeOf(`vars.#${variable.id}`, variable.name, variableType(variable.type), false, {
          label: variable.name,
          ...(variable.scope === 'viewer' ? { inputs: [viewer], typeNote: 'per viewer' } : {}),
        }),
      ),
    });
  }

  const byGroup = new Map<string, ValueNode[]>();
  for (const value of context.catalog.values) {
    const inputs = Object.entries(value.inputs).map(([name, field]) => inputOf(name, field));
    // A result with one field (Balance: `{ balance }`) is offered as that field, in one row.
    const only = Object.entries(usableFields(value.output));
    const [single] = only.length === 1 ? only : [];
    const node = nodeOf(
      single === undefined
        ? `${value.plugin}.${value.member}`
        : `${value.plugin}.${value.member}.${single[0]}`,
      single === undefined ? value.member : single[0],
      single === undefined ? value.output : single[1].type,
      value.mayBeMissing || (single?.[1].optional ?? false),
      {
        label: value.label,
        ...(value.description === undefined ? {} : { description: value.description }),
        ...(inputs.length === 0 ? {} : { inputs }),
      },
    );
    byGroup.set(value.group, [...(byGroup.get(value.group) ?? []), node]);
  }
  for (const id of GROUP_ORDER) {
    const nodes = byGroup.get(id);
    if (nodes === undefined) continue;
    const label = GROUP_LABELS[id];
    groups.push({ label, crumb: label, nodes });
  }

  groups.push({
    label: 'Time',
    nodes: [nodeOf('now', 'now', { kind: 'time' }, false, { label: 'Now' })],
  });
  return groups;
}

const SHORTCUTS = ['user', 'connection'] as const;

/**
 * The rows of an event trigger's payload: its fields, where `user` and `source.connection` are
 * the shortcuts `user` and `connection` when `shortcuts` (picking them stores the shortcut).
 */
function payloadNodes(
  root: string,
  type: FlowType,
  optional: boolean,
  shortcuts: ReadonlySet<string>,
  shared: ReadonlySet<string>,
): ValueNode[] {
  return Object.entries(usableFields(type)).flatMap(([name, field]) => {
    const path = `${root}.${name}`;
    const extra = fieldExtra(field);
    if (name === 'user' && field.type.kind === 'viewer') {
      // Offered once, in Any Trigger.
      if (shared.has('user')) return [];
      if (shortcuts.has('user')) {
        return [nodeOf('user', 'user', field.type, false, { ...extra, shortcutFor: path })];
      }
    }
    const node = markOptional(
      nodeOf(path, name, field.type, optional || field.optional, extra),
      optional,
    );
    if (name !== 'source') return [node];
    if (shared.has('connection')) {
      return [{ ...node, children: node.children.filter((child) => child.key !== 'connection') }];
    }
    if (!shortcuts.has('connection')) return [node];
    return [
      {
        ...node,
        children: node.children.map((child) => {
          if (child.key !== 'connection') return child;
          return nodeOf('connection', 'connection', child.type, false, {
            ...pickExtra(child),
            shortcutFor: child.expr,
          });
        }),
      },
    ];
  });
}

/** A value only some triggers give: it and every field inside it may be missing. */
function markOptional(node: ValueNode, optional: boolean): ValueNode {
  if (!optional) return node;
  return {
    ...node,
    optional: true,
    children: node.children.map((child) => markOptional(child, true)),
  };
}

/** The extra fields of a node, to rebuild it under another expression. */
const pickExtra = (node: ValueNode): NodeExtra => ({
  ...(node.label === undefined ? {} : { label: node.label }),
  ...(node.description === undefined ? {} : { description: node.description }),
});

/**
 * The group of one trigger's own values, headed by its label. `one`: the flow's only trigger
 * (its user and connection are the shortcuts); `several`: one of a flow's triggers (values marked
 * optional unless every trigger gives them; user and connection sit in Any Trigger); `only-when`:
 * as the trigger gives them, for its "Only when".
 */
function triggerGroup(
  trigger: Trigger,
  context: FlowContext,
  roots: Roots,
  mode: 'one' | 'several' | 'only-when',
): ValueGroup | undefined {
  const own = rootsOfTrigger(trigger, context);
  const label = triggerLabel(trigger, context.catalog, context.variables);
  const head = { label, crumb: label, hint: 'trigger' };
  const merged = mode === 'only-when' ? own : roots;
  if (trigger.type === 'event' && own.payload) {
    const { root } = own.payload;
    const type = merged.types.get(root) ?? own.payload.type;
    const shortcuts = new Set(
      mode === 'several' ? [] : SHORTCUTS.filter((name) => own.types.has(name)),
    );
    // In Any Trigger already: the shared user and connection.
    const shared = new Set(
      mode === 'several' ? SHORTCUTS.filter((name) => roots.types.has(name)) : [],
    );
    const optional = merged.optional.has(root);
    // The whole payload, for settings that take it (Reply's To); only shown where it fits.
    const whole: ValueNode = {
      expr: root,
      key: root,
      type,
      optional,
      label: humanize(root),
      children: [],
    };
    const nodes = payloadNodes(root, type, optional, shortcuts, shared);
    return nodes.length === 0 ? undefined : { ...head, nodes: [whole, ...nodes] };
  }
  if (trigger.type === 'variable') {
    const names = [...own.types.keys()].filter((name) => mode !== 'several' || name === 'change');
    const nodes = names.map((name) =>
      nodeOf(
        name,
        name,
        merged.types.get(name) ?? { kind: 'unsupported', why: '' },
        merged.optional.has(name),
      ),
    );
    return nodes.length === 0 ? undefined : { ...head, nodes };
  }
  return undefined;
}

/**
 * What an "Only when" of trigger `index` can use: that trigger's own values (as it gives them,
 * nothing optional) and the variables.
 */
export function triggerValueTree(flow: Flow, context: FlowContext, index: number): ValueGroup[] {
  const trigger = flow.triggers[index];
  if (trigger === undefined) return [];
  const own = rootsOfTrigger(trigger, context);
  const groups: ValueGroup[] = [];
  const group = triggerGroup(trigger, context, own, 'only-when');
  if (group) groups.push(group);
  const variables = context.variables.filter(
    (variable) => variable.scope === 'global' || own.types.has('user'),
  );
  if (variables.length > 0) {
    groups.push({
      label: 'Variables',
      crumb: 'Variables',
      nodes: variables.map((variable) =>
        nodeOf(`vars.#${variable.id}`, variable.name, variableType(variable.type), false, {
          label: variable.name,
          ...(variable.scope === 'viewer' ? { typeNote: 'per viewer' } : {}),
        }),
      ),
    });
  }
  return groups;
}

/** Choice values -> their current labels in a plugin value's fixed arguments. */
function labelled<E extends Expr>(expr: E, context: FlowContext): E {
  if (expr.kind !== 'path' || context.choices === undefined) return expr;
  const [root, second] = expr.path;
  const value = context.catalog.values.find((v) => v.plugin === root && v.member === second);
  if (value === undefined) return expr;
  const args = Object.fromEntries(
    Object.entries(expr.args).map(([name, arg]) => {
      const input = Object.hasOwn(value.inputs, name) ? value.inputs[name] : undefined;
      const rpc = input?.type.kind === 'text' ? input.type.choice : undefined;
      if (arg.kind !== 'literal' || rpc === undefined) return [name, arg];
      const label = context.choices?.get(rpc)?.find((o) => o.value === String(arg.value))?.label;
      return [name, label === undefined ? arg : { ...arg, value: label }];
    }),
  );
  return { ...expr, args };
}

/**
 * Ids -> names in an expression's path (`steps.#ab12` -> `steps.Charge redeemer`), and choice
 * values -> labels in its arguments.
 */
function named<E extends Expr>(expr: E, flow: Flow, context: FlowContext): E {
  if (expr.kind !== 'path') return expr;
  const args = Object.fromEntries(
    Object.entries(expr.args).map(([key, arg]) => [
      key,
      arg.kind === 'path' ? named(arg, flow, context) : arg,
    ]),
  );
  const withArgs = labelled({ ...expr, args }, context);
  const [root, second, ...rest] = expr.path;
  if (second?.startsWith('#') !== true) return withArgs;
  const id = second.slice(1);
  let name: string | undefined;
  if (root === 'steps') name = findBlock(flow.blocks, id)?.name;
  if (root === 'vars') name = context.variables.find((v) => v.id === id)?.name;
  return name === undefined ? withArgs : { ...withArgs, path: [root ?? '', name, ...rest] };
}

/** An expression as people read it: paths with step and variable names. */
export function displayExpr(expr: string, flow: Flow, context: FlowContext): string {
  const parsed = parseExpr(expr);
  return parsed.ok ? printExpr(named(parsed.expr, flow, context)) : expr;
}

export type TemplatePart =
  { readonly text: string } | { readonly expr: string; readonly shown: string };

/** A template as text and value parts, for showing values as tokens. */
export function templateParts(template: string, flow: Flow, context: FlowContext): TemplatePart[] {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return [{ text: template }];
  return parsed.template.parts.map((part) =>
    typeof part === 'string'
      ? { text: part }
      : { expr: printExpr(part), shown: printExpr(named(part, flow, context)) },
  );
}

/** What a text setting stores for its pill field's text and Stop choice. */
export function textSetting(template: string, stop: boolean): Setting {
  const only = onlyValue(template);
  return stop && only !== undefined
    ? { kind: 'value', expr: only, ifMissing: 'stop' }
    : { kind: 'text', template };
}

/** The pill field's text and Stop choice for a stored text setting. */
export function textOfSetting(setting: Setting | undefined): {
  readonly template: string;
  readonly stop: boolean;
} {
  if (setting?.kind === 'value') {
    return { template: `{${setting.expr}}`, stop: setting.ifMissing === 'stop' };
  }
  if (setting?.kind === 'text') return { template: setting.template, stop: false };
  return { template: '', stop: false };
}

/** An input folds away while it's optional and unset, or still bound to its default. */
export function isFolded(
  field: FlowField,
  setting: Setting | undefined,
  flow: Flow,
  context: FlowContext,
): boolean {
  if (setting === undefined) return field.optional;
  if (setting.kind !== 'value') return false;
  const bound = defaultExpr(field.type, rootsOf(flow, context));
  return bound !== undefined && setting.expr === bound;
}

/**
 * Folding (an input hidden under "More options" while unset or on its default) is for plugin
 * step inputs only: who and what a subflow or a variable step acts on is always shown.
 */
export function foldsAway(
  block: Block,
  field: FlowField,
  setting: Setting | undefined,
  flow: Flow,
  context: FlowContext,
): boolean {
  // Who a step acts on is always shown.
  if (field.type.kind === 'viewer') return false;
  return block.type === 'step' && isFolded(field, setting, flow, context);
}

/** The test viewer placeholders and previews use. */
export const TEST_VIEWER = { id: 'test-viewer', login: 'testviewer', displayName: 'TestViewer' };

const platformOf = (connection: string): string => connection.split(':')[0] ?? 'twitch';

/** Placeholders for a viewer's extra fields (a chat user's `badges`). */
function extraSamples(
  type: Extract<FlowType, { kind: 'viewer' }>,
  connection: string,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(type.extra ?? {})
      .filter(([, field]) => !field.optional)
      .map(([name, field]) => [name, inputSample(field.type, name, connection)]),
  );
}

/** A placeholder for a value of `type` (optional fields left out). */
export function sampleOf(type: FlowType, key: string, connection: string): unknown {
  switch (type.kind) {
    case 'viewer':
      return {
        ...TEST_VIEWER,
        platform: platformOf(connection),
        connection,
        ...extraSamples(type, connection),
      };
    case 'number':
      return type.min ?? 42;
    case 'text':
      return type.values?.[0] ?? `sample ${key}`;
    case 'yesno':
      return false;
    case 'connection':
      return connection;
    case 'target':
      return { connection };
    case 'list':
      return [];
    case 'object':
      return Object.fromEntries(
        Object.entries(type.fields)
          .filter(([, field]) => !field.optional)
          .map(([name, field]) => [name, sampleOf(field.type, name, connection)]),
      );
    case 'time':
      return Math.floor(Date.now() / 60_000) * 60_000;
    case 'unsupported':
      return undefined;
  }
}

/** Sample root values for template previews: the trigger's object, `user`, `connection`, inputs. */
export function samplesFor(
  flow: Flow,
  context: FlowContext,
  connection: string,
): Record<string, unknown> {
  const roots = rootsOf(flow, context);
  return Object.fromEntries(
    [...roots.types].map(([name, type]) => [name, sampleOf(type, name, connection)]),
  );
}

/**
 * A placeholder of an event's input (what plugins emit, and what a test run takes): users are
 * plain platform users, `platform` follows the connection, optional fields are left out.
 */
export function inputSample(type: FlowType, key: string, connection: string): unknown {
  if (type.kind === 'viewer') return { ...TEST_VIEWER, ...extraSamples(type, connection) };
  if (type.kind === 'text' && key === 'platform') return platformOf(connection);
  if (type.kind === 'object') {
    return Object.fromEntries(
      Object.entries(type.fields)
        .filter(([, field]) => !field.optional)
        .map(([name, field]) => [name, inputSample(field.type, name, connection)]),
    );
  }
  return sampleOf(type, key, connection);
}

export function placeholderPayload(
  trigger: CatalogTrigger,
  connection: string,
): Record<string, unknown> {
  const sample = inputSample(trigger.payload, trigger.root, connection);
  return typeof sample === 'object' && sample !== null ? (sample as Record<string, unknown>) : {};
}
