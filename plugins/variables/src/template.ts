/**
 * Display templates. They are stored with variable ids (`{vars.#<id>}`) so a rename keeps working,
 * and edited with names (`{vars.hydrate}`). Same syntax and formats as flow templates.
 */
import { parseTemplate, printTemplate, type Expr, type PathExpr } from '@petalbot/flows';

export interface KnownVariable {
  readonly id: string;
  readonly name: string;
  readonly scope: 'global' | 'viewer';
}

const isVariablePath = (expr: Expr): expr is PathExpr =>
  expr.kind === 'path' && expr.path[0] === 'vars' && expr.path[1] !== undefined;

/** Names -> ids, or why the template can't be shown. */
export function toIds(
  text: string,
  variables: readonly KnownVariable[],
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string } {
  const parsed = parseTemplate(text);
  if (!parsed.ok) return { ok: false, error: parsed.errors[0]?.message ?? 'Invalid template' };
  const parts: (string | Expr)[] = [];
  for (const part of parsed.template.parts) {
    if (typeof part === 'string' || part.kind === 'call') {
      parts.push(part);
      continue;
    }
    if (!isVariablePath(part)) return { ok: false, error: 'Only variables can be shown here' };
    const [, key = '', ...rest] = part.path;
    const variable = key.startsWith('#')
      ? variables.find((candidate) => `#${candidate.id}` === key)
      : variables.find((candidate) => candidate.name === key);
    if (variable === undefined) return { ok: false, error: `No variable "${key}"` };
    if (variable.scope !== 'global') {
      return {
        ok: false,
        error: `"${variable.name}" is per viewer; only global variables can be shown here`,
      };
    }
    parts.push({ ...part, path: ['vars', `#${variable.id}`, ...rest] });
  }
  return { ok: true, text: printTemplate({ parts }) };
}

/** Ids -> names for editing; unknown ids stay as they are. */
export function toNames(text: string, variables: readonly KnownVariable[]): string {
  const parsed = parseTemplate(text);
  if (!parsed.ok) return text;
  return printTemplate({
    parts: parsed.template.parts.map((part) => {
      if (typeof part === 'string' || !isVariablePath(part)) return part;
      const [, key = '', ...rest] = part.path;
      const name = variables.find((candidate) => `#${candidate.id}` === key)?.name;
      return name === undefined ? part : { ...part, path: ['vars', name, ...rest] };
    }),
  });
}

/** The variable ids a stored template shows, once each, in order. */
export function variableIdsOf(text: string): string[] {
  const parsed = parseTemplate(text);
  if (!parsed.ok) return [];
  const ids: string[] = [];
  for (const part of parsed.template.parts) {
    if (typeof part === 'string' || !isVariablePath(part)) continue;
    const key = part.path[1] ?? '';
    if (key.startsWith('#') && !ids.includes(key.slice(1))) ids.push(key.slice(1));
  }
  return ids;
}
