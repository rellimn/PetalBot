/**
 * A trigger's "Only when" checks, evaluated when the event arrives and before a run exists. They
 * read only the trigger's values and variables, so this is synchronous; the checker refuses
 * plugin values and steps in them.
 */
import {
  callValue,
  firstFailing,
  formatValue,
  isCheck,
  parseExpr,
  parseTemplate,
  renderTemplate,
  type Check,
  type Condition,
  type PathExpr,
  type Resolved,
  type Setting,
} from '@petalbot/flows';
import { errorMessage } from '../names.ts';
import { evaluateCheck } from './checks.ts';
import type { VariableStore, ViewerKey } from './variable-store.ts';

export type OnlyWhen =
  | { readonly passed: true }
  | { readonly passed: false; readonly failing: Check }
  | { readonly passed: false; readonly error: string };

/** A check that can't be read (an unknown variable): the event is skipped. */
class Unreadable extends Error {}

const MISSING: Resolved = { ok: false, missing: true };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function walk(value: unknown, path: readonly string[]): Resolved {
  let current = value;
  for (const key of path) {
    if (!isRecord(current) || !Object.hasOwn(current, key)) return MISSING;
    current = current[key];
  }
  return current === undefined || current === null ? MISSING : { ok: true, value: current };
}

function readPath(
  expr: PathExpr,
  roots: ReadonlyMap<string, unknown>,
  variables: VariableStore,
): Resolved {
  const [root, second, ...rest] = expr.path;
  if (root === undefined) return MISSING;
  if (root === 'vars') {
    const variable = second === undefined ? undefined : variables.get(second.replace(/^#/, ''));
    if (variable === undefined) throw new Unreadable(`Unknown variable "${second ?? ''}"`);
    let viewer: ViewerKey | undefined;
    if (variable.scope === 'viewer') {
      const arg = expr.args.viewer;
      const resolved =
        arg === undefined
          ? walk(roots.get('user'), [])
          : arg.kind === 'literal'
            ? MISSING
            : readPath(arg, roots, variables);
      if (!resolved.ok) return MISSING;
      viewer = resolved.value as ViewerKey;
    }
    return { ok: true, value: variables.read(variable.id, viewer) };
  }
  // The checker allows only roots and variables here; a root another trigger gives is missing.
  return walk(roots.get(root), second === undefined ? [] : [second, ...rest]);
}

/** A setting's value; undefined when missing (a check then sees "not set"). */
function read(
  setting: Setting | undefined,
  roots: ReadonlyMap<string, unknown>,
  variables: VariableStore,
): unknown {
  if (setting === undefined) return undefined;
  switch (setting.kind) {
    case 'fixed':
      return setting.value;
    case 'value': {
      const parsed = parseExpr(setting.expr);
      if (!parsed.ok) throw new Unreadable(parsed.errors.map((e) => e.message).join('; '));
      const expr = parsed.expr;
      const format = (value: unknown) =>
        expr.formats.length > 0 ? formatValue(value, expr.formats) : value;
      if (expr.kind === 'call') return format(callValue(expr));
      const resolved = readPath(expr, roots, variables);
      if (resolved.ok) return format(resolved.value);
      return expr.fallback === undefined ? undefined : format(expr.fallback.value);
    }
    case 'text': {
      const parsed = parseTemplate(setting.template);
      if (!parsed.ok) throw new Unreadable(parsed.errors.map((e) => e.message).join('; '));
      const values = new Map<PathExpr, Resolved>();
      for (const part of parsed.template.parts) {
        if (typeof part !== 'string' && part.kind === 'path')
          values.set(part, readPath(part, roots, variables));
      }
      const rendered = renderTemplate(parsed.template, (expr) => values.get(expr) ?? MISSING);
      if (rendered.failed !== undefined) throw new Unreadable(rendered.failed);
      return rendered.text;
    }
  }
}

/** Whether `roots` pass the checks; the first failing check, or why they can't be read. */
export function checkOnlyWhen(
  condition: Condition | undefined,
  roots: ReadonlyMap<string, unknown>,
  variables: VariableStore,
): OnlyWhen {
  if (condition === undefined) return { passed: true };
  const results = new Map<Check, boolean>();
  const evaluate = (item: Check | Condition): void => {
    if (!isCheck(item)) {
      for (const inner of item.items) evaluate(inner);
      return;
    }
    let passed: boolean;
    try {
      passed = evaluateCheck(
        item.op,
        read(item.left, roots, variables),
        read(item.right, roots, variables),
      );
    } catch (error) {
      if (error instanceof Unreadable) throw error;
      throw new Unreadable(errorMessage(error));
    }
    results.set(item, item.not ? !passed : passed);
  };
  try {
    evaluate(condition);
  } catch (error) {
    return { passed: false, error: errorMessage(error) };
  }
  const failing = firstFailing(condition, (check) => results.get(check) === true);
  return failing === undefined ? { passed: true } : { passed: false, failing };
}
