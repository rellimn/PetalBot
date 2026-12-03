import {
  parseTemplate,
  toFlowField,
  type FlowField,
  type FlowType,
  type PathExpr,
} from '@petalbot/flows';
import type { TriggerFields } from '@petalbot/sdk';
import type { ArgSpec } from './model.ts';

type TriggerField = TriggerFields[string][string];
type FieldType = TriggerField['type'];

/** The usage reply when a command has none of its own. */
export const DEFAULT_USAGE = '{problem} Usage: {usage}';

function idsIn(expr: PathExpr, ids: Set<string>): void {
  const [root, name] = expr.path;
  if (root === 'vars' && name?.startsWith('#') === true) ids.add(name.slice(1));
  for (const arg of Object.values(expr.args)) if (arg.kind === 'path') idsIn(arg, ids);
}

/** The variable ids a stored template reads (`{vars.#id}`). */
export function variableIdsOf(template: string): string[] {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return [];
  const ids = new Set<string>();
  for (const part of parsed.template.parts) {
    if (typeof part !== 'string' && part.kind === 'path') idsIn(part, ids);
  }
  return [...ids];
}

/** An argument's flow type; `plugin` answers plugin types (undefined: unknown, shown as text). */
export function argFieldType(
  arg: ArgSpec,
  plugin: (type: string) => FieldType | undefined,
): FieldType {
  switch (arg.type) {
    case 'word':
    case 'rest':
      return { kind: 'text' };
    case 'choice':
      return { kind: 'text', values: arg.values ?? [] };
    case 'number':
      return { kind: 'number', integer: arg.integer === true };
    case 'viewer':
      return { kind: 'viewer' };
    case 'time':
      return { kind: 'time' };
    case 'duration':
      return { kind: 'number', integer: true };
    default:
      return plugin(arg.type) ?? { kind: 'text' };
  }
}

/** The typed fields of `command.args` for flows: missing only when optional without default. */
export function argFields(
  args: readonly ArgSpec[],
  plugin: (type: string) => FieldType | undefined,
): Record<string, TriggerField> {
  return Object.fromEntries(
    args.map((arg) => [
      arg.name,
      {
        label: arg.name,
        optional: !arg.required && arg.default === undefined,
        type: argFieldType(arg, plugin),
      },
    ]),
  );
}

const TEXT: FlowField = { type: { kind: 'text' }, optional: false, label: '' };

/** The flow types `core.render` gets for a command's values (so times show as times). */
export function renderTypes(
  fields: Readonly<Record<string, TriggerField>>,
  extra: Readonly<Record<string, FlowType>> = {},
): Record<string, FlowType> {
  const args: Record<string, FlowField> = Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, toFlowField(field)]),
  );
  return {
    user: { kind: 'viewer' },
    connection: { kind: 'connection' },
    command: {
      kind: 'object',
      fields: {
        name: { ...TEXT, label: 'Typed name' },
        id: { ...TEXT, label: 'Message id' },
        text: { ...TEXT, label: 'Text' },
        args: { type: { kind: 'object', fields: args }, optional: false, label: 'Arguments' },
      },
    },
    ...extra,
  };
}
