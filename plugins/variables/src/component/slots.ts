/**
 * Slots in markup use the flow template syntax with slot names as paths (`{current}`,
 * `{n | plural 'sub' 'subs'}`), and number slots reach CSS as `--<name>`.
 */
import { expressionsOf, parseTemplate, printTemplate, type Expr } from '@petalbot/flows';
import type { ComponentBody, Slot, SlotValues } from './schema.ts';

/** Problems with the markup's slot templates, e.g. `Unknown slot "goal"`; [] when fine. */
export function checkSlotTemplates(markup: string, slots: readonly Slot[]): string[] {
  const parsed = parseTemplate(markup);
  if (!parsed.ok) return [...new Set(parsed.errors.map((error) => error.message))];
  const names = new Set(slots.map((slot) => slot.name));
  const problems = expressionsOf(parsed.template).flatMap((expr) => {
    if (expr.kind === 'call') return [`Functions like ${expr.fn} can't be used here`];
    const [first] = expr.path;
    return expr.path.length === 1 && first !== undefined && names.has(first)
      ? []
      : [`Unknown slot "${expr.path.join('.')}"`];
  });
  return [...new Set(problems)];
}

function renamed(expr: Expr, from: string, to: string): Expr {
  if (expr.kind === 'call') return expr;
  const args = Object.fromEntries(
    Object.entries(expr.args).map(([key, arg]) => [
      key,
      arg.kind === 'path' ? renamed(arg, from, to) : arg,
    ]),
  );
  const path = expr.path.length === 1 && expr.path[0] === from ? [to] : expr.path;
  return { ...expr, path, args: args as typeof expr.args };
}

/** The component with slot `id` renamed in the markup's templates and in the CSS (`--old`). */
export function renameSlot(body: ComponentBody, id: string, name: string): ComponentBody {
  const slot = body.slots.find((candidate) => candidate.id === id);
  if (slot === undefined) return body;
  const from = slot.name;
  const parsed = parseTemplate(body.markup);
  const markup = parsed.ok
    ? printTemplate({
        parts: parsed.template.parts.map((part) =>
          typeof part === 'string' ? part : renamed(part, from, name),
        ),
      })
    : body.markup;
  const css = body.css.replace(new RegExp(`--${from}(?![A-Za-z0-9_-])`, 'g'), `--${name}`);
  return {
    ...body,
    markup,
    css,
    slots: body.slots.map((candidate) =>
      candidate.id === id ? { ...candidate, name } : candidate,
    ),
  };
}

/** A slot's value from text (a sample or fixed text): numeric text is a number in a number slot. */
export function valueOfText(slot: Pick<Slot, 'type'>, text: string): string | number {
  const number = Number(text);
  return slot.type === 'number' && text.trim() !== '' && Number.isFinite(number) ? number : text;
}

/** `--<name>` values of the number slots: the number, or '0' for anything else. */
export function numberProperties(
  slots: readonly Slot[],
  values: SlotValues,
): Record<string, string> {
  const properties: Record<string, string> = {};
  for (const slot of slots) {
    if (slot.type !== 'number') continue;
    const value = values[slot.name];
    properties[slot.name] =
      typeof value === 'number' && Number.isFinite(value) ? String(value) : '0';
  }
  return properties;
}
