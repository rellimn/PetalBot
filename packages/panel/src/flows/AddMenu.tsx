import { Plus } from 'lucide-react';
import { useState } from 'react';
import { rootsOf, type Block, type Flow, type FlowContext } from '@petalbot/flows';
import { Input, Popover } from '@petalbot/ui-sdk';
import { VariableDialog } from '../variables/VariableDialog.tsx';
import { CONTROL_LABELS, newControl, newStep, type ControlType, type LaneRef } from './blocks.ts';
import { pluginName } from './values.ts';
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

/** "+ Add" at the end of a lane: actions by plugin, control flow, variables. */
export function AddMenu({
  at,
  flow,
  context,
  onAdd,
}: {
  readonly at: LaneRef;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly onAdd: (block: Block) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState<ControlType | null>(null);
  const query = search.trim().toLowerCase();
  const matches = (entry: Entry) => query === '' || entry.label.toLowerCase().includes(query);

  const plugins = new Map<string, Entry[]>();
  for (const step of context.catalog.steps.toSorted((a, b) => a.label.localeCompare(b.label))) {
    const entry = { label: step.label, make: () => newStep(step) };
    plugins.set(step.plugin, [...(plugins.get(step.plugin) ?? []), entry]);
  }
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
  const entryOf = (type: ControlType): Entry => ({
    label: CONTROL_LABELS[type],
    make: () => newControl(type, { ...context, flows: subflows }, outputs, roots),
    // Without variables, a variable step starts with creating one.
    ...(variables.includes(type) && context.variables.length === 0 ? { creates: type } : {}),
  });

  const pick = (entry: Entry) => {
    setOpen(false);
    setSearch('');
    if (entry.creates !== undefined) setCreating(entry.creates);
    else onAdd(entry.make());
  };
  const list = (entries: readonly Entry[]) => (
    <ul className={styles.addList}>
      {entries.map((entry) => (
        <li key={entry.label}>
          <button
            type="button"
            className={styles.pick}
            onClick={() => {
              pick(entry);
            }}
          >
            {entry.label}
          </button>
        </li>
      ))}
    </ul>
  );
  const actionGroups = [...plugins]
    .map(([plugin, entries]) => [plugin, entries.filter(matches)] as const)
    .filter(([, entries]) => entries.length > 0);
  const controls = control.map(entryOf).filter(matches);
  const variableEntries = variables.map(entryOf).filter(matches);

  return (
    <div className={styles.addSlot}>
      <Popover
        label="Add"
        align="start"
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setSearch('');
        }}
        trigger={
          <button
            type="button"
            className={styles.addButton}
            aria-label={`Add to ${LANE_NAMES[at.lane]}`}
          >
            <Plus size={16} aria-hidden /> Add
          </button>
        }
      >
        <div className={styles.picker}>
          <Input
            aria-label="Search blocks"
            placeholder="Search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
          {actionGroups.length > 0 ? (
            <section className={styles.pickerGroup}>
              <h4>Actions</h4>
              {actionGroups.map(([plugin, entries]) => (
                <div key={plugin} className={styles.addPlugin}>
                  <h5>{pluginName(context.catalog, plugin)}</h5>
                  {list(entries)}
                </div>
              ))}
            </section>
          ) : null}
          {controls.length > 0 ? (
            <section className={styles.pickerGroup}>
              <h4>Control flow</h4>
              {list(controls)}
            </section>
          ) : null}
          {variableEntries.length > 0 ? (
            <section className={styles.pickerGroup}>
              <h4>Variables</h4>
              {list(variableEntries)}
            </section>
          ) : null}
          {actionGroups.length + controls.length + variableEntries.length === 0 ? (
            <p className={styles.muted}>Nothing matches.</p>
          ) : null}
        </div>
      </Popover>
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
