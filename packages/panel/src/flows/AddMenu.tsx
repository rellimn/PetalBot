import { useRef, useState, type ComponentProps } from 'react';
import { rootsOf, type Block, type Flow, type FlowContext } from '@petalbot/flows';
import { icons, Button, SearchMenu, type SearchMenuGroup } from '@petalbot/ui-sdk';
import { VariableDialog } from '../variables/VariableDialog.tsx';
import { GROUP_ICONS, GROUP_LABELS, GROUP_ORDER } from '../shell/navigation.ts';
import {
  CONTROL_LABELS,
  laneKey,
  newControl,
  newStep,
  type ControlType,
  type LaneRef,
} from './blocks.ts';
import styles from './flows.module.css';

const LANE_NAMES: Readonly<Record<LaneRef['lane'], string>> = {
  root: 'the flow',
  then: 'Then',
  else: 'Else',
  body: 'the loop',
  failure: 'If this fails',
};

interface Entry {
  readonly label: string;
  readonly make: () => Block;
  /** Picking it opens New variable first; the step uses the created variable. */
  readonly creates?: ControlType;
}

/**
 * "Add step" at the end of a lane: a searchable menu of steps by sidebar group, then Variables and
 * Control Flow.
 */
export function AddMenu({
  at,
  flow,
  context,
  onAdd,
  defaultOpen = false,
}: {
  readonly at: LaneRef;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly onAdd: (block: Block) => void;
  /** Opens the menu as it appears (Add step in an empty read-only flow started editing). */
  readonly defaultOpen?: boolean;
}) {
  const [creating, setCreating] = useState<ControlType | null>(null);
  const [open, setOpen] = useState(defaultOpen);
  // A picked step takes the focus (its first line opens); the menu leaves it there.
  const added = useRef(false);
  const subflows = context.flows.filter((f) => f.kind === 'subflow' && f.id !== flow.id);
  const control: ControlType[] = [
    'if',
    'forEach',
    'repeat',
    'wait',
    ...(subflows.length > 0 ? (['runSubflow'] as const) : []),
    'stop',
    'fail',
    ...(flow.kind === 'subflow' ? (['setOutput'] as const) : []),
  ];
  const variables: ControlType[] = ['setVariable', 'addVariable', 'resetVariable'];
  const outputs = flow.outputs;
  const roots = rootsOf(flow, context);

  // What each entry adds, by its id.
  const entries = new Map<string, Entry>();
  const entryOf = (type: ControlType) => {
    entries.set(type, {
      label: CONTROL_LABELS[type],
      make: () => newControl(type, { ...context, flows: subflows }, outputs, roots),
      // Without variables, a variable step starts with creating one.
      ...(variables.includes(type) && context.variables.length === 0 ? { creates: type } : {}),
    });
    return { id: type, label: CONTROL_LABELS[type] };
  };
  const steps = context.catalog.steps.toSorted((a, b) => a.label.localeCompare(b.label));
  const groups: SearchMenuGroup[] = [
    ...GROUP_ORDER.map((id) => ({
      id,
      label: GROUP_LABELS[id],
      icon: GROUP_ICONS[id],
      entries: steps
        .filter((step) => step.group === id)
        .map((step) => {
          entries.set(step.id, { label: step.label, make: () => newStep(step) });
          return {
            id: step.id,
            label: step.label,
            ...(step.description === undefined ? {} : { description: step.description }),
          };
        }),
    })),
    { id: 'variables', label: 'Variables', entries: variables.map(entryOf) },
    { id: 'control', label: 'Control Flow', entries: control.map(entryOf) },
  ];

  return (
    <div className={styles.addSlot}>
      <SearchMenu
        label="Add step"
        searchLabel="Search steps"
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          if (!added.current) return;
          added.current = false;
          event.preventDefault();
        }}
        groups={groups}
        onPick={(picked) => {
          const entry = entries.get(picked.id);
          if (entry === undefined) return;
          added.current = true;
          if (entry.creates !== undefined) setCreating(entry.creates);
          else onAdd(entry.make());
        }}
        trigger={<AddStepButton lane={LANE_NAMES[at.lane]} data-lane={laneKey(at)} />}
      />
      {creating === null ? null : (
        <VariableDialog
          defaultScope={roots.types.has('user') ? 'viewer' : 'global'}
          onCreated={(variable) => {
            onAdd(newControl(creating, { ...context, variables: [variable] }, outputs, roots));
          }}
          onClose={() => {
            setCreating(null);
          }}
        />
      )}
    </div>
  );
}

/** The "Add step" button of a lane ("Add step to Then"). */
export function AddStepButton({
  lane,
  ...rest
}: { readonly lane: string } & Omit<ComponentProps<'button'>, 'children'>) {
  return (
    <Button variant="ghost" size="sm" icon={icons.Add} aria-label={`Add step to ${lane}`} {...rest}>
      Add step
    </Button>
  );
}
