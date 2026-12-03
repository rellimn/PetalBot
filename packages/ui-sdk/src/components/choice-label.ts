import { useChoiceLists } from '../host.ts';
import type { ChoiceLabel } from '../values/pill-label.ts';
import type { ValueGroup, ValueNode } from '../values/values.ts';

/** The choice lists the groups' value inputs use (currencies for Balance). */
function choiceRpcs(groups: readonly ValueGroup[]): string[] {
  const rpcs = new Set<string>();
  const visit = (node: ValueNode) => {
    for (const input of node.inputs ?? []) {
      if (input.type.kind === 'text' && input.type.choice !== undefined)
        rpcs.add(input.type.choice);
    }
    node.children.forEach(visit);
  };
  groups.forEach((group) => {
    group.nodes.forEach(visit);
  });
  return [...rpcs].sort();
}

/**
 * Names stored choice inputs (ids) by their label, for pills ("of Dewdrops"); `key` changes when
 * the lists arrive or change, so pills drawn before can be drawn again.
 */
export function useChoiceLabel(groups: readonly ValueGroup[]): {
  readonly choiceLabel: ChoiceLabel;
  readonly key: string;
} {
  const lists = useChoiceLists(choiceRpcs(groups));
  return {
    key: JSON.stringify([...lists]),
    choiceLabel: (input, value) => {
      const rpc = input.type.kind === 'text' ? input.type.choice : undefined;
      const choices = rpc === undefined ? undefined : lists.get(rpc);
      return choices?.find((choice) => choice.value === value || choice.label === value)?.label;
    },
  };
}
