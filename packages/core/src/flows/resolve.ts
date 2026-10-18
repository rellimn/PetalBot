/**
 * Resolves settings while a run executes: fixed values, value chips and templates. A value is
 * read when the step that mentions it runs, once per step (the cache), never re-parsed.
 */
import {
  callValue,
  defaultExpr,
  formatValue,
  parseExpr,
  parseTemplate,
  printExpr,
  renderTemplate,
  type FlowField,
  type FlowType,
  type PathExpr,
  type Resolved,
  type Setting,
} from '@petalbot/flows';
import { errorMessage } from '../names.ts';
import type { RunScope } from './scope.ts';
import type { ViewerKey } from './variable-store.ts';

/** Plugin values read during one step, by RPC and input. */
export type ValueCache = Map<string, Promise<Resolved>>;

export type SettingResult =
  | { readonly ok: true; readonly value: unknown; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly missing: string }
  | { readonly ok: false; readonly error: string };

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

/** Converts a value to what a field expects where flows allow it (connection -> target, number -> text). */
export function coerce(value: unknown, type: FlowType | undefined): unknown {
  if (type?.kind === 'target' && typeof value === 'string') return { connection: value };
  if (type?.kind === 'text' && typeof value === 'number') return String(value);
  return value;
}

async function resolveArg(
  arg: PathExpr | { readonly kind: 'literal'; readonly value: string | number },
  scope: RunScope,
  cache: ValueCache,
): Promise<Resolved> {
  return arg.kind === 'literal' ? { ok: true, value: arg.value } : resolvePath(arg, scope, cache);
}

/** The value behind a path: a root, a step output, a variable or a plugin value. */
export async function resolvePath(
  expr: PathExpr,
  scope: RunScope,
  cache: ValueCache,
): Promise<Resolved> {
  const [root, second, ...rest] = expr.path;
  if (root === undefined) return MISSING;
  if (root === 'steps') {
    const outputs = second === undefined ? undefined : scope.steps.get(second.replace(/^#/, ''));
    return outputs === undefined ? MISSING : walk(outputs, rest);
  }
  if (root === 'vars') {
    const variable =
      second === undefined ? undefined : scope.variables.get(second.replace(/^#/, ''));
    if (variable === undefined) return { ok: false, error: `Unknown variable "${second ?? ''}"` };
    let viewer: ViewerKey | undefined;
    if (variable.scope === 'viewer') {
      const arg = expr.args.viewer;
      const resolved =
        arg === undefined ? walk(scope.roots.get('user'), []) : await resolveArg(arg, scope, cache);
      if (!resolved.ok) return resolved;
      viewer = resolved.value as ViewerKey;
    }
    return { ok: true, value: scope.variables.read(variable.id, viewer) };
  }
  // A root another trigger of the flow gives is missing in this run, not unknown.
  if (scope.roots.has(root) || scope.rootTypes.types.has(root)) {
    return walk(scope.roots.get(root), second === undefined ? [] : [second, ...rest]);
  }
  const value = scope.catalog.values.find((v) => v.plugin === root && v.member === second);
  if (value === undefined) return { ok: false, error: `Unknown value "${expr.path.join('.')}"` };
  const input: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(value.inputs)) {
    const arg = expr.args[name];
    const bound = arg ?? defaultArg(field, scope);
    if (bound === undefined) {
      if (field.optional) continue;
      return { ok: false, error: `${field.label} of ${value.label} has no value` };
    }
    const resolved = await resolveArg(bound, scope, cache);
    if (!resolved.ok) return resolved;
    input[name] = coerce(resolved.value, field.type);
  }
  const call = Object.keys(value.inputs).length === 0 ? undefined : input;
  const key = `${value.id}:${call === undefined ? '' : JSON.stringify(call)}`;
  let pending = cache.get(key);
  if (pending === undefined) {
    pending = scope.call(value.id, call).then(
      (output): Resolved =>
        output === undefined || output === null ? MISSING : { ok: true, value: output },
      (error: unknown): Resolved => ({ ok: false, error: errorMessage(error) }),
    );
    cache.set(key, pending);
  }
  const output = await pending;
  return output.ok ? walk(output.value, rest) : output;
}

function defaultArg(field: FlowField, scope: RunScope): PathExpr | undefined {
  const root = defaultExpr(field.type, scope.rootTypes);
  return root === undefined ? undefined : { kind: 'path', path: [root], args: {}, formats: [] };
}

/** Resolves a setting; `field` (when known) decides conversions such as connection -> target. */
export async function resolveSetting(
  setting: Setting,
  field: FlowField | undefined,
  scope: RunScope,
  cache: ValueCache,
): Promise<SettingResult> {
  switch (setting.kind) {
    case 'fixed':
      return { ok: true, value: coerce(setting.value, field?.type), warnings: [] };
    case 'value': {
      const parsed = parseExpr(setting.expr);
      if (!parsed.ok) return { ok: false, error: parsed.errors.map((e) => e.message).join('; ') };
      const expr = parsed.expr;
      if (expr.kind === 'call') {
        // Typed like the checker types it: random is a number unless formatted.
        const raw =
          expr.formats.length > 0 ? formatValue(callValue(expr), expr.formats) : callValue(expr);
        return { ok: true, value: coerce(raw, field?.type), warnings: [] };
      }
      const resolved = await resolvePath(expr, scope, cache);
      const formatted = (value: unknown) =>
        expr.formats.length > 0 ? formatValue(value, expr.formats) : value;
      if (resolved.ok)
        return { ok: true, value: coerce(formatted(resolved.value), field?.type), warnings: [] };
      if (expr.fallback)
        return {
          ok: true,
          value: coerce(formatted(expr.fallback.value), field?.type),
          warnings: [],
        };
      if ('error' in resolved) return { ok: false, error: resolved.error };
      if (setting.ifMissing === 'empty') return { ok: true, value: undefined, warnings: [] };
      return { ok: false, missing: printExpr({ ...expr, formats: [] }) };
    }
    case 'text': {
      const parsed = parseTemplate(setting.template);
      if (!parsed.ok) return { ok: false, error: parsed.errors.map((e) => e.message).join('; ') };
      const values = new Map<PathExpr, Resolved>();
      for (const part of parsed.template.parts) {
        if (typeof part !== 'string' && part.kind === 'path')
          values.set(part, await resolvePath(part, scope, cache));
      }
      const rendered = renderTemplate(parsed.template, (expr) => values.get(expr) ?? MISSING);
      if (rendered.failed !== undefined) return { ok: false, error: rendered.failed };
      return { ok: true, value: rendered.text, warnings: rendered.warnings };
    }
  }
}
