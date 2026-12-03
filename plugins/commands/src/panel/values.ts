/**
 * What the template fields of the Commands page offer and preview with: `user`, `command`
 * (with its typed arguments), extra values (`problem`, a plugin's reply values) and variables.
 */
import { fieldsOfType, humanize, toFlowField, variableType, type FlowType } from '@petalbot/flows';
import type { CoreVariableInfo, TriggerFields } from '@petalbot/sdk';
import type { ValueGroup, ValueNode } from '@petalbot/ui-sdk';
import { renderTypes } from '../templates.ts';

type Fields = Readonly<Record<string, TriggerFields[string][string]>>;

const SAMPLE_VIEWER = {
  id: 'test-viewer',
  login: 'testviewer',
  displayName: 'TestViewer',
  platform: 'twitch',
  connection: 'twitch:test',
};

function nodeOf(
  expr: string,
  key: string,
  type: FlowType,
  optional: boolean,
  label: string,
  description?: string,
): ValueNode {
  return {
    expr,
    key,
    type,
    optional,
    label,
    ...(description === undefined ? {} : { description }),
    children: Object.entries(fieldsOfType(type)).map(([name, field]) =>
      nodeOf(`${expr}.${name}`, name, field.type, field.optional, field.label, field.description),
    ),
  };
}

/** The value groups: the command's values, then the variables (by name). */
export function valueGroups(
  name: string,
  fields: Fields,
  variables: readonly CoreVariableInfo[],
  extra: Readonly<Record<string, FlowType>> = {},
): ValueGroup[] {
  const types = renderTypes(fields, extra);
  const roots = ['user', 'command', ...Object.keys(extra)];
  return [
    {
      label: `!${name}`,
      // "Command > User": the name would only repeat the editor it is in.
      crumb: 'Command',
      nodes: roots.flatMap((root) => {
        const type = types[root];
        return type === undefined ? [] : [nodeOf(root, root, type, false, humanize(root))];
      }),
    },
    {
      label: 'Variables',
      crumb: 'Variables',
      nodes: variables.map((variable) => ({
        ...nodeOf(
          `vars.${variable.name}`,
          variable.name,
          variableType(variable.type),
          false,
          variable.name,
        ),
        ...(variable.scope === 'viewer' ? { typeNote: 'per viewer' } : {}),
      })),
    },
  ];
}

/**
 * The values of a list item text: the item's own first (under the text's label), then the
 * command's (`user` is whoever used the command, not the item's viewer) and variables.
 */
export function itemValueGroups(
  name: string,
  label: string,
  fields: Fields,
  variables: readonly CoreVariableInfo[],
  extra: Readonly<Record<string, FlowType>>,
): ValueGroup[] {
  const [command, ...rest] = valueGroups(name, fields, variables, extra);
  if (command === undefined) return rest;
  const own = new Set(Object.keys(extra));
  return [
    { label, crumb: label, nodes: command.nodes.filter((node) => own.has(node.key)) },
    { ...command, nodes: command.nodes.filter((node) => !own.has(node.key)) },
    ...rest,
  ];
}

function sampleOf(type: FlowType, now: number): unknown {
  switch (type.kind) {
    case 'text':
      return type.values?.[0] ?? 'text';
    case 'number':
      return type.integer ? 5 : 1.5;
    case 'yesno':
      return true;
    case 'viewer':
      return SAMPLE_VIEWER;
    case 'time':
      return now;
    default:
      return undefined;
  }
}

/** Preview values and their types for the same roots. */
export function previewValues(
  name: string,
  fields: Fields,
  extra: Readonly<Record<string, FlowType>> = {},
  extraSamples: Readonly<Record<string, unknown>> = {},
): { samples: Record<string, unknown>; types: Record<string, FlowType> } {
  const now = Date.now();
  const args = Object.fromEntries(
    Object.entries(fields).map(([arg, field]) => [arg, sampleOf(toFlowField(field).type, now)]),
  );
  return {
    samples: {
      user: SAMPLE_VIEWER,
      connection: SAMPLE_VIEWER.connection,
      command: { name, args, id: 'm1', text: `!${name}` },
      ...Object.fromEntries(Object.entries(extra).map(([key, type]) => [key, sampleOf(type, now)])),
      ...extraSamples,
    },
    types: renderTypes(fields, extra),
  };
}
