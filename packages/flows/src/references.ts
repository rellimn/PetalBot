/**
 * What a flow refers to outside itself: plugin blocks, its triggers, subflows,
 * variables and plugin-owned items picked through `choice()` fields. Import lists the ones that
 * don't exist on the target instance and rewrites them to what the user picked instead.
 */
import type { Catalog } from './catalog.ts';
import {
  isCheck,
  mapBlocks,
  settingsOf,
  walkBlocks,
  type Block,
  type Condition,
  type Flow,
  type Setting,
  type Trigger,
} from './schema.ts';
import { parseExpr, parseTemplate, printExpr, printTemplate, type Expr } from './template.ts';

export interface Reference {
  readonly kind: 'block' | 'trigger' | 'subflow' | 'variable' | 'choice';
  /** `block:<plugin>.<member>`, `trigger:<event>`, `subflow:<id>`, `variable:<id>`, `choice:<rpc>:<value>`. */
  readonly key: string;
  readonly label: string;
  /** Block ids that use it (`trigger` for the trigger). */
  readonly where: readonly string[];
}

/** The `choice()` RPC of each step input and trigger filter field, by block call or event. */
function choiceFields(catalog: Catalog, id: string): Readonly<Record<string, string>> {
  const step = catalog.steps.find((s) => s.id === id);
  const trigger = catalog.triggers.find((t) => t.id === id);
  const fields = step?.inputs ?? trigger?.filter ?? {};
  const out: Record<string, string> = {};
  for (const [key, field] of Object.entries(fields)) {
    if (field.type.kind === 'text' && field.type.choice !== undefined) out[key] = field.type.choice;
  }
  return out;
}

function exprsOf(setting: Setting): Expr[] {
  if (setting.kind === 'value') {
    const parsed = parseExpr(setting.expr);
    return parsed.ok ? [parsed.expr] : [];
  }
  if (setting.kind === 'text') {
    const parsed = parseTemplate(setting.template);
    return parsed.ok ? parsed.template.parts.filter((p): p is Expr => typeof p !== 'string') : [];
  }
  return [];
}

function variablesIn(setting: Setting): string[] {
  return exprsOf(setting).flatMap((expr) =>
    expr.kind === 'path' && expr.path[0] === 'vars' && expr.path[1]?.startsWith('#') === true
      ? [expr.path[1].slice(1)]
      : [],
  );
}

/** Every setting of a condition, nested groups included. */
function conditionSettings(condition: Condition): Setting[] {
  return condition.items.flatMap((item) =>
    isCheck(item) ? [item.left, ...(item.right ? [item.right] : [])] : conditionSettings(item),
  );
}

export function referencesOf(flow: Flow, catalog: Catalog): Reference[] {
  const found = new Map<string, { kind: Reference['kind']; label: string; where: string[] }>();
  const add = (kind: Reference['kind'], key: string, label: string, where: string) => {
    const entry = found.get(key) ?? { kind, label, where: [] };
    if (!entry.where.includes(where)) entry.where.push(where);
    found.set(key, entry);
  };
  for (const trigger of flow.triggers) {
    if (trigger.type === 'event') {
      add('trigger', `trigger:${trigger.event}`, trigger.event, 'trigger');
      const choices = choiceFields(catalog, trigger.event);
      for (const [key, fixed] of Object.entries(trigger.filter)) {
        const rpc = choices[key];
        if (rpc !== undefined && typeof fixed === 'string')
          add('choice', `choice:${rpc}:${fixed}`, fixed, 'trigger');
      }
    } else if (trigger.type === 'variable') {
      add('variable', `variable:${trigger.variable}`, trigger.variable, 'trigger');
    }
    if ((trigger.type === 'event' || trigger.type === 'variable') && trigger.onlyWhen) {
      for (const setting of conditionSettings(trigger.onlyWhen)) {
        for (const id of variablesIn(setting)) add('variable', `variable:${id}`, id, 'trigger');
      }
    }
  }
  walkBlocks(flow.blocks, (block) => {
    if (block.type === 'step') {
      const id = `${block.call.plugin}.${block.call.member}`;
      add('block', `block:${id}`, block.name, block.id);
      const choices = choiceFields(catalog, id);
      for (const [key, setting] of Object.entries(block.settings)) {
        const rpc = choices[key];
        if (rpc !== undefined && setting.kind === 'fixed' && typeof setting.value === 'string') {
          add('choice', `choice:${rpc}:${setting.value}`, setting.value, block.id);
        }
      }
    }
    if (block.type === 'runSubflow')
      add('subflow', `subflow:${block.subflow}`, block.name, block.id);
    if (
      block.type === 'setVariable' ||
      block.type === 'addVariable' ||
      block.type === 'resetVariable'
    ) {
      add('variable', `variable:${block.variable}`, block.variable, block.id);
    }
    for (const [, setting] of settingsOf(block)) {
      for (const id of variablesIn(setting)) add('variable', `variable:${id}`, id, block.id);
    }
  });
  return [...found].map(([key, entry]) => ({ key, ...entry }));
}

function rewriteExpr(expr: Expr, variables: ReadonlyMap<string, string>): Expr {
  if (expr.kind !== 'path') return expr;
  const [root, second, ...rest] = expr.path;
  const args = Object.fromEntries(
    Object.entries(expr.args).map(([name, arg]) => [
      name,
      arg.kind === 'path' ? rewriteExpr(arg, variables) : arg,
    ]),
  );
  const replaced =
    root === 'vars' && second?.startsWith('#') === true
      ? variables.get(second.slice(1))
      : undefined;
  return {
    ...expr,
    args,
    ...(replaced === undefined ? {} : { path: ['vars', `#${replaced}`, ...rest] }),
  } as Expr;
}

function rewriteSetting(setting: Setting, variables: ReadonlyMap<string, string>): Setting {
  if (setting.kind === 'value') {
    const parsed = parseExpr(setting.expr);
    return parsed.ok
      ? { ...setting, expr: printExpr(rewriteExpr(parsed.expr, variables)) }
      : setting;
  }
  if (setting.kind === 'text') {
    const parsed = parseTemplate(setting.template);
    if (!parsed.ok) return setting;
    const parts = parsed.template.parts.map((p) =>
      typeof p === 'string' ? p : rewriteExpr(p, variables),
    );
    return { ...setting, template: printTemplate({ parts }) };
  }
  return setting;
}

function rewriteCondition(condition: Condition, variables: ReadonlyMap<string, string>): Condition {
  return {
    ...condition,
    items: condition.items.map((item) =>
      isCheck(item)
        ? {
            ...item,
            left: rewriteSetting(item.left, variables),
            ...(item.right ? { right: rewriteSetting(item.right, variables) } : {}),
          }
        : rewriteCondition(item, variables),
    ),
  };
}

const ids = (bindings: Readonly<Record<string, string>>, kind: string) =>
  new Map(
    Object.entries(bindings).flatMap(([key, to]) =>
      key.startsWith(`${kind}:`) ? [[key.slice(kind.length + 1), to] as [string, string]] : [],
    ),
  );

/** Replaces references by key: `bindings[key]` is the new member id, event, flow/variable id or choice value. */
export function rewriteReferences(
  flow: Flow,
  bindings: Readonly<Record<string, string>>,
  catalog: Catalog,
): Flow {
  const variables = ids(bindings, 'variable');
  const subflows = ids(bindings, 'subflow');
  const members = ids(bindings, 'block');
  const choice = (rpc: string, value: unknown) =>
    typeof value === 'string' ? (bindings[`choice:${rpc}:${value}`] ?? value) : value;
  const triggers = flow.triggers.map((trigger): Trigger => {
    if (trigger.type === 'event') {
      const event = bindings[`trigger:${trigger.event}`] ?? trigger.event;
      const choices = choiceFields(catalog, trigger.event);
      const filter = Object.fromEntries(
        Object.entries(trigger.filter).map(([key, fixed]) => {
          const rpc = choices[key];
          return [key, rpc === undefined ? fixed : choice(rpc, fixed)];
        }),
      );
      return {
        ...trigger,
        event,
        filter,
        ...(trigger.onlyWhen ? { onlyWhen: rewriteCondition(trigger.onlyWhen, variables) } : {}),
      };
    }
    if (trigger.type === 'variable') {
      return {
        ...trigger,
        variable: variables.get(trigger.variable) ?? trigger.variable,
        ...(trigger.onlyWhen ? { onlyWhen: rewriteCondition(trigger.onlyWhen, variables) } : {}),
      };
    }
    return trigger;
  });
  const blocks = mapBlocks(flow.blocks, (block): Block => {
    switch (block.type) {
      case 'step': {
        const id = `${block.call.plugin}.${block.call.member}`;
        const choices = choiceFields(catalog, id);
        const settings = Object.fromEntries(
          Object.entries(block.settings).map(([key, setting]) => {
            const rpc = choices[key];
            const rewritten = rewriteSetting(setting, variables);
            return [
              key,
              rpc !== undefined && rewritten.kind === 'fixed'
                ? { ...rewritten, value: choice(rpc, rewritten.value) }
                : rewritten,
            ];
          }),
        );
        const target = members.get(id);
        const [plugin = block.call.plugin, member = block.call.member] = target?.split('.') ?? [];
        return { ...block, settings, call: { ...block.call, plugin, member } };
      }
      case 'runSubflow':
        return {
          ...block,
          subflow: subflows.get(block.subflow) ?? block.subflow,
          inputs: Object.fromEntries(
            Object.entries(block.inputs).map(([k, s]) => [k, rewriteSetting(s, variables)]),
          ),
        };
      case 'setVariable':
        return {
          ...block,
          variable: variables.get(block.variable) ?? block.variable,
          value: rewriteSetting(block.value, variables),
          ...(block.viewer ? { viewer: rewriteSetting(block.viewer, variables) } : {}),
        };
      case 'addVariable':
        return {
          ...block,
          variable: variables.get(block.variable) ?? block.variable,
          amount: rewriteSetting(block.amount, variables),
          ...(block.viewer ? { viewer: rewriteSetting(block.viewer, variables) } : {}),
        };
      case 'resetVariable':
        return {
          ...block,
          variable: variables.get(block.variable) ?? block.variable,
          ...(block.viewer ? { viewer: rewriteSetting(block.viewer, variables) } : {}),
        };
      case 'wait':
        return { ...block, seconds: rewriteSetting(block.seconds, variables) };
      case 'repeat':
        return { ...block, times: rewriteSetting(block.times, variables) };
      case 'forEach':
        return { ...block, list: rewriteSetting(block.list, variables) };
      case 'setOutput':
        return { ...block, value: rewriteSetting(block.value, variables) };
      case 'fail':
        return { ...block, reason: rewriteSetting(block.reason, variables) };
      case 'if':
        return { ...block, condition: rewriteCondition(block.condition, variables) };
      case 'stop':
        return block;
    }
  });
  return { ...flow, triggers, blocks };
}
