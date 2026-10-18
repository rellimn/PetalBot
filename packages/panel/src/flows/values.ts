import {
  assignable,
  defaultExpr,
  fieldsOfType,
  parseExpr,
  parseTemplate,
  paramType,
  printExpr,
  printTemplate,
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
import type { FlowList } from './api.ts';
import { enclosingLoops, findBlock, stepsBefore } from './blocks.ts';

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
 * outputs, as the list has them) and the variables.
 */
export function contextOf(catalog: Catalog, list: FlowList): FlowContext {
  return {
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

/** A value a field can use, with the fields inside it. */
export interface ValueNode {
  /** The stored expression (`steps.#<id>.x`, `vars.#<id>`). */
  readonly expr: string;
  /** The last segment, as the tree shows it. */
  readonly key: string;
  readonly type: FlowType;
  /** This value may be missing (the field itself, not its parents). */
  readonly optional: boolean;
  readonly children: readonly ValueNode[];
  /** Shown instead of the type label (a trigger's root shows the trigger). */
  readonly typeName?: string;
  /** Shown after the type, e.g. "shortcut for message.user". */
  readonly note?: string;
}

export interface ValueGroup {
  readonly label: string;
  readonly nodes: readonly ValueNode[];
  readonly note?: string;
}

function nodeOf(
  expr: string,
  key: string,
  type: FlowType,
  optional: boolean,
  extra: Pick<ValueNode, 'typeName' | 'note'> = {},
): ValueNode {
  // Lists are leaves: For each takes the whole list.
  const fields = type.kind === 'list' ? {} : fieldsOfType(type);
  return {
    expr,
    key,
    type,
    optional,
    children: Object.entries(fields).map(([name, field]) =>
      nodeOf(`${expr}.${name}`, name, field.type, field.optional),
    ),
    ...extra,
  };
}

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
  if (!parsed.ok || parsed.expr.kind !== 'path') return undefined;
  const path = parsed.expr.path.join('.');
  return findNode(tree ?? valueTree(flow, context, blockId), path)?.type;
}

function findNode(groups: readonly ValueGroup[], expr: string): ValueNode | undefined {
  const walk = (nodes: readonly ValueNode[]): ValueNode | undefined => {
    for (const node of nodes) {
      if (node.expr === expr) return node;
      if (expr.startsWith(`${node.expr}.`)) {
        const inner = walk(node.children);
        if (inner) return inner;
      }
    }
    return undefined;
  };
  for (const group of groups) {
    const found = walk(group.nodes);
    if (found) return found;
  }
  return undefined;
}

/** Reading order of every block, for sorting. */
function orderOf(blocks: readonly Block[]): Map<string, number> {
  const order = new Map<string, number>();
  walkBlocks(blocks, (block) => order.set(block.id, order.size));
  return order;
}

/**
 * What a field of block `blockId` can use, grouped: Shortcuts, the trigger (Inputs in subflows,
 * Change for variable triggers), earlier steps, plugin values, variables.
 */
export function valueTree(
  flow: Flow,
  context: FlowContext,
  blockId: string | undefined,
): ValueGroup[] {
  const roots = rootsOf(flow, context);
  const groups: ValueGroup[] = [];
  const targets = shortcutTargets(flow, context);

  if (targets.size > 0) {
    groups.push({
      label: 'Shortcuts',
      nodes: [...targets].map(([shortcut, target]) =>
        nodeOf(shortcut, shortcut, roots.types.get(shortcut) ?? { kind: 'viewer' }, false, {
          note: `shortcut for ${target}`,
        }),
      ),
    });
  } else if (flow.kind === 'flow' && flow.triggers.length > 1) {
    const shortcuts = SHORTCUTS.flatMap((name) => {
      const type = roots.types.get(name);
      return type === undefined
        ? []
        : [
            nodeOf(name, name, type, roots.optional.has(name), {
              note: 'from the trigger that fired',
            }),
          ];
    });
    if (shortcuts.length > 0) groups.push({ label: 'Shortcuts', nodes: shortcuts });
  }

  if (flow.kind === 'subflow') {
    if (flow.inputs.length > 0) {
      groups.push({
        label: 'Inputs',
        nodes: flow.inputs.map((param) =>
          nodeOf(param.name, param.name, paramType(param.type), false),
        ),
      });
    }
  } else {
    const seen = new Set<string>();
    for (const trigger of flow.triggers) {
      const group = triggerGroup(trigger, context, roots, flow.triggers.length === 1);
      if (group === undefined || seen.has(group.label)) continue;
      seen.add(group.label);
      groups.push(group);
    }
    const which = roots.types.get(TRIGGER_ROOT);
    if (flow.triggers.length > 1 && which !== undefined) {
      groups.push({ label: 'Trigger', nodes: [nodeOf(TRIGGER_ROOT, TRIGGER_ROOT, which, false)] });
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
      return [nodeOf(`steps.#${block.id}`, block.name, { kind: 'object', fields }, false)];
    });
    if (nodes.length > 0) groups.push({ label: 'Steps', nodes });
  }

  const byPlugin = new Map<string, ValueNode[]>();
  for (const value of context.catalog.values) {
    const usable = Object.values(value.inputs).every(
      (input) => input.optional || defaultExpr(input.type, roots) !== undefined,
    );
    if (!usable) continue;
    const node = nodeOf(
      `${value.plugin}.${value.member}`,
      value.member,
      value.output,
      value.mayBeMissing,
    );
    byPlugin.set(value.plugin, [...(byPlugin.get(value.plugin) ?? []), node]);
  }
  for (const [plugin, nodes] of byPlugin) groups.push({ label: plugin, nodes });

  const variables = context.variables.filter(
    (variable) => variable.scope === 'global' || roots.types.has('user'),
  );
  if (variables.length > 0) {
    groups.push({
      label: 'Variables',
      nodes: variables.map((variable) =>
        nodeOf(`vars.#${variable.id}`, variable.name, variableType(variable.type), false, {
          ...(variable.scope === 'viewer' ? { note: 'per viewer: for user' } : {}),
        }),
      ),
    });
  }
  return groups;
}

const SHORTCUTS = ['user', 'connection'] as const;

/**
 * The group of one trigger's own values: `Trigger: <label>` with its root (optional unless every
 * trigger gives it), or `Change` for variable triggers.
 */
function triggerGroup(
  trigger: Trigger,
  context: FlowContext,
  roots: Roots,
  only: boolean,
): ValueGroup | undefined {
  const own = rootsOfTrigger(trigger, context);
  if (trigger.type === 'event' && own.payload) {
    const { root } = own.payload;
    const label = context.catalog.triggers.find((t) => t.id === trigger.event)?.label;
    return {
      label: `Trigger: ${label ?? trigger.event}`,
      nodes: [
        nodeOf(root, root, roots.types.get(root) ?? own.payload.type, roots.optional.has(root), {
          ...(label === undefined ? {} : { typeName: label }),
        }),
      ],
    };
  }
  if (trigger.type === 'variable') {
    const names = [...own.types.keys()].filter((name) => only || name === 'change');
    return {
      label: 'Change',
      nodes: names.map((name) =>
        nodeOf(
          name,
          name,
          roots.types.get(name) ?? { kind: 'unsupported', why: '' },
          roots.optional.has(name),
        ),
      ),
    };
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
  const label =
    trigger.type === 'event'
      ? `Trigger: ${context.catalog.triggers.find((t) => t.id === trigger.event)?.label ?? trigger.event}`
      : 'Change';
  const nodes = [...own.types].map(([name, type]) => nodeOf(name, name, type, false));
  if (nodes.length > 0) groups.push({ label, nodes });
  const variables = context.variables.filter(
    (variable) => variable.scope === 'global' || own.types.has('user'),
  );
  if (variables.length > 0) {
    groups.push({
      label: 'Variables',
      nodes: variables.map((variable) =>
        nodeOf(`vars.#${variable.id}`, variable.name, variableType(variable.type), false, {
          ...(variable.scope === 'viewer' ? { note: 'per viewer: for user' } : {}),
        }),
      ),
    });
  }
  return groups;
}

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

/** Ids -> names in an expression's path (`steps.#ab12` -> `steps.Charge redeemer`). */
function named<E extends Expr>(expr: E, flow: Flow, context: FlowContext): E {
  if (expr.kind !== 'path') return expr;
  const [root, second, ...rest] = expr.path;
  if (second?.startsWith('#') !== true) return expr;
  const id = second.slice(1);
  let name: string | undefined;
  if (root === 'steps') name = findBlock(flow.blocks, id)?.name;
  if (root === 'vars') name = context.variables.find((v) => v.id === id)?.name;
  return name === undefined ? expr : { ...expr, path: [root ?? '', name, ...rest] };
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

/** A stored template with names instead of ids, for the text box (the checker maps them back). */
export function editableTemplate(template: string, flow: Flow, context: FlowContext): string {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return template;
  return printTemplate({
    parts: parsed.template.parts.map((part) =>
      typeof part === 'string' ? part : named(part, flow, context),
    ),
  });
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
