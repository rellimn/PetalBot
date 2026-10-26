/**
 * Variables in stored templates are ids (`vars.#<id>`), so renaming one breaks nothing; people
 * type and read names (`vars.deaths`). These rewrite one form into the other.
 */
import type { Variable } from './schema.ts';
import { parseTemplate, printTemplate, type Expr } from './template.ts';

type Named = readonly Pick<Variable, 'id' | 'name'>[];

function rewritten(expr: Expr, second: (name: string) => string | undefined): Expr {
  if (expr.kind !== 'path') return expr;
  const args = Object.fromEntries(
    Object.entries(expr.args).map(([key, arg]) => [
      key,
      arg.kind === 'path' ? rewritten(arg, second) : arg,
    ]),
  );
  const [root, name, ...rest] = expr.path;
  const replaced = root === 'vars' && name !== undefined ? second(name) : undefined;
  return {
    ...expr,
    path: replaced === undefined ? expr.path : ['vars', replaced, ...rest],
    args: args as typeof expr.args,
  };
}

function rewriteTemplate(template: string, second: (name: string) => string | undefined): string {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return template;
  return printTemplate({
    parts: parsed.template.parts.map((part) =>
      typeof part === 'string' ? part : rewritten(part, second),
    ),
  });
}

/** `vars.<name>` -> `vars.#<id>`; unknown names and templates that don't parse stay as they are. */
export function templateWithIds(template: string, variables: Named): string {
  return rewriteTemplate(template, (name) => {
    if (name.startsWith('#')) return undefined;
    const id = variables.find((variable) => variable.name === name)?.id;
    return id === undefined ? undefined : `#${id}`;
  });
}

/** `vars.#<id>` -> `vars.<name>`; unknown ids stay as they are. */
export function templateWithNames(template: string, variables: Named): string {
  return rewriteTemplate(template, (name) =>
    name.startsWith('#')
      ? variables.find((variable) => `#${variable.id}` === name)?.name
      : undefined,
  );
}
