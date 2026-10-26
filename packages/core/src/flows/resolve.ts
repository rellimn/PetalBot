/**
 * Resolves settings while a run executes: fixed values, value chips and templates. A value is
 * read when the step that mentions it runs, once per step (the cache), never re-parsed.
 */
import {
  callValue,
  defaultExpr,
  fieldsOfType,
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

/** The type at `path` inside `type`, as far as it is known. */
function typeAt(type: FlowType | undefined, path: readonly string[]): FlowType | undefined {
  let current = type;
  for (const key of path) {
    if (current === undefined) return undefined;
    current = Object.hasOwn(fieldsOfType(current), key)
      ? fieldsOfType(current)[key]?.type
      : undefined;
  }
  return current;
}

/** A walked value with its type attached, when the type is known. */
function typed(resolved: Resolved, type: FlowType | undefined): Resolved {
  return resolved.ok && type !== undefined ? { ...resolved, type } : resolved;
}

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
    const path = second === undefined ? [] : [second, ...rest];
    return typed(walk(scope.roots.get(root), path), typeAt(scope.rootTypes.types.get(root), path));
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
  return output.ok ? typed(walk(output.value, rest), typeAt(value.output, rest)) : output;
}

/** How rendering shows times: in the scope's zone, at this moment. */
export const renderOptions = (scope: RunScope) => ({
  ...(scope.timeZone === undefined ? {} : { timeZone: scope.timeZone }),
  now: Date.now(),
});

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
        const options = renderOptions(scope);
        const raw =
          expr.formats.length > 0
            ? formatValue(callValue(expr, options.now), expr.formats, {
                ...options,
                ...(expr.fn === 'now' ? { type: { kind: 'time' } as const } : {}),
              })
            : callValue(expr, options.now);
        return { ok: true, value: coerce(raw, field?.type), warnings: [] };
      }
      const resolved = await resolvePath(expr, scope, cache);
      const formatted = (value: unknown) =>
        expr.formats.length > 0
          ? formatValue(value, expr.formats, {
              ...renderOptions(scope),
              ...(resolved.ok && resolved.type !== undefined ? { type: resolved.type } : {}),
            })
          : value;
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
      const rendered = await renderText(setting.template, scope, cache);
      return rendered.ok
        ? { ok: true, value: rendered.text, warnings: rendered.warnings }
        : { ok: false, error: rendered.error };
    }
  }
}

export type RenderedText =
  | { readonly ok: true; readonly text: string; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly error: string };

/**
 * Renders a template against a scope, as a flow step's text setting: parse errors and values that
 * fail without `??` fail it; missing values render empty with a warning.
 */
export async function renderText(
  template: string,
  scope: RunScope,
  cache: ValueCache = new Map(),
): Promise<RenderedText> {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return { ok: false, error: parsed.errors.map((e) => e.message).join('; ') };
  const values = new Map<PathExpr, Resolved>();
  for (const part of parsed.template.parts) {
    if (typeof part !== 'string' && part.kind === 'path')
      values.set(part, await resolvePath(part, scope, cache));
  }
  const rendered = renderTemplate(
    parsed.template,
    (expr) => values.get(expr) ?? MISSING,
    renderOptions(scope),
  );
  if (rendered.failed !== undefined) return { ok: false, error: rendered.failed };
  return { ok: true, text: rendered.text, warnings: rendered.warnings };
}
