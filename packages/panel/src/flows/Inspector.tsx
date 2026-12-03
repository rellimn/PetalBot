import { useState, type ReactNode } from 'react';
import {
  MAX_TRIGGERS,
  PARAM_TYPES,
  paramType,
  rootsOf,
  variableType,
  type Trigger,
  type Block,
  type Condition,
  type Flow,
  type FlowContext,
  type FlowField,
  type FlowType,
  type Problem,
  type Setting,
} from '@petalbot/flows';
import {
  icons,
  Button,
  Checkbox,
  ConfirmButton,
  Dialog,
  Field,
  IconButton,
  Input,
  MoreOptions,
  NumberInput,
  Select,
  typeLabel,
  useConnection,
} from '@petalbot/ui-sdk';
import { useChoices } from '@petalbot/ui-sdk/host';
import {
  findBlock,
  initialSetting,
  moveBlock,
  removeBlock,
  removeTrigger,
  updateBlock,
} from './blocks.ts';
import { numberCheck, useNumberField } from './numbers.ts';
import { CheckLine, ConditionLines, FixedValue, Problems, SettingValue } from './Canvas.tsx';
import { ConditionEditor } from './ConditionEditor.tsx';
import { triggerChoice, triggerOf } from './NewFlowDialog.tsx';
import { TriggerMenu, TriggerSelect } from './TriggerMenu.tsx';
import { errorText } from '../plugins/actions.tsx';
import { VariableDialog } from '../variables/VariableDialog.tsx';
import { SettingField } from './SettingField.tsx';
import { foldsAway, triggerLabel, triggerValueTree } from './values.ts';
import styles from './flows.module.css';

export interface InspectorProps {
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly problems: readonly Problem[];
  readonly selected: string;
  /** Edit mode: the changed flow. */
  readonly onChange?: (flow: Flow) => void;
  /** Selects another block (after a remove: the trigger). */
  readonly onSelect?: (id: string) => void;
}

/** An If fails only when a check can't be read; steps fail when they do. */
const failureLabel = (block: Block): string =>
  block.type === 'if' ? "If a check can't be read" : 'If this fails';
const IF_FAILURE_HELP =
  "A plugin value can't be read (its plugin is stopped or fails). A false check, or a missing value, goes to Else.";

const FAILURE_TEXT = {
  stop: 'Stop the flow',
  continue: 'Continue',
  handle: 'Run steps, then stop',
} as const;

/** The fields of a block with their settings, in the order the side panel lists them. */
export function fieldsOf(
  block: Block,
  context: FlowContext,
  flow?: Flow,
): { key: string; field: FlowField; setting: Setting | undefined }[] {
  const entry = (key: string, field: FlowField, setting: Setting | undefined) => ({
    key,
    field,
    setting,
  });
  const plain = (key: string, type: FlowField['type'], label: string) => ({
    type,
    optional: false,
    label,
  });
  switch (block.type) {
    case 'step': {
      const step = context.catalog.steps.find(
        (s) => s.plugin === block.call.plugin && s.member === block.call.member,
      );
      if (!step) {
        return Object.entries(block.settings).map(([key, setting]) =>
          entry(key, plain(key, { kind: 'unsupported', why: 'unknown step' }, key), setting),
        );
      }
      return Object.entries(step.inputs).map(([key, field]) =>
        entry(key, field, block.settings[key]),
      );
    }
    case 'forEach':
      return [
        entry(
          'list',
          plain('list', { kind: 'list', of: { kind: 'unsupported', why: 'any' } }, 'List'),
          block.list,
        ),
      ];
    case 'repeat':
      return [
        entry(
          'times',
          plain('times', { kind: 'number', integer: true, min: 1, max: 100 }, 'Times'),
          block.times,
        ),
      ];
    case 'wait':
      return [
        entry(
          'seconds',
          plain('seconds', { kind: 'number', integer: false, min: 0, max: 3600 }, 'Seconds'),
          block.seconds,
        ),
      ];
    case 'fail':
      return [entry('reason', plain('reason', { kind: 'text' }, 'Reason'), block.reason)];
    case 'runSubflow': {
      const subflow = context.flows.find((f) => f.id === block.subflow);
      return (subflow?.inputs ?? []).map((param) =>
        entry(
          param.name,
          plain(param.name, paramType(param.type), param.label ?? param.name),
          block.inputs[param.name],
        ),
      );
    }
    case 'setVariable':
    case 'addVariable':
    case 'resetVariable': {
      const variable = context.variables.find((v) => v.id === block.variable);
      const fields: { key: string; field: FlowField; setting: Setting | undefined }[] = [];
      if (variable?.scope === 'viewer') {
        fields.push(entry('viewer', plain('viewer', { kind: 'viewer' }, 'Viewer'), block.viewer));
      }
      if (block.type === 'setVariable' && variable) {
        fields.push(
          entry('value', plain('value', variableType(variable.type), 'Value'), block.value),
        );
      }
      if (block.type === 'addVariable') {
        fields.push(
          entry(
            'amount',
            plain('amount', { kind: 'number', integer: false }, 'Amount'),
            block.amount,
          ),
        );
      }
      return fields;
    }
    case 'setOutput': {
      const output = flow?.outputs.find((param) => param.name === block.output);
      return [
        entry(
          'value',
          plain('value', output ? paramType(output.type) : { kind: 'text' }, 'Value'),
          block.value,
        ),
      ];
    }
    case 'if':
    case 'stop':
      return [];
  }
}

/** Outputs a block gives later steps, with their types. */
export function outputsOf(
  block: Block,
  context: FlowContext,
): readonly { key: string; type: string }[] {
  if (block.type === 'step') {
    const step = context.catalog.steps.find(
      (s) => s.plugin === block.call.plugin && s.member === block.call.member,
    );
    return Object.entries(step?.outputs ?? {}).map(([key, field]) => ({
      key,
      type: typeLabel(field.type, field.optional),
    }));
  }
  if (block.type === 'runSubflow') {
    const subflow = context.flows.find((f) => f.id === block.subflow);
    return (subflow?.outputs ?? []).map((param) => ({
      key: param.name,
      type: typeLabel(paramType(param.type)),
    }));
  }
  if (block.type === 'forEach')
    return [
      { key: 'item', type: 'list item' },
      { key: 'index', type: 'whole number' },
    ];
  if (block.type === 'repeat') return [{ key: 'index', type: 'whole number' }];
  return [];
}

export function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className={styles.inspectorSection} aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** The side panel: what the selected block (or the trigger) does, read-only. */
export function Inspector({
  flow,
  context,
  problems,
  selected,
  onChange,
  onSelect,
}: InspectorProps) {
  if (selected === 'trigger' || selected.startsWith('trigger:')) {
    const index = selected === 'trigger' ? undefined : Number(selected.slice('trigger:'.length));
    return (
      <TriggerInspector
        flow={flow}
        context={context}
        problems={problems}
        {...(index === undefined ? {} : { index })}
        {...(onChange ? { onChange } : {})}
        {...(onSelect ? { onSelect } : {})}
      />
    );
  }
  const block = findBlock(flow.blocks, selected);
  if (block === undefined) return <p className={styles.muted}>Select a step to see it here.</p>;
  const step =
    block.type === 'step'
      ? context.catalog.steps.find(
          (s) => s.plugin === block.call.plugin && s.member === block.call.member,
        )
      : undefined;
  const fields = fieldsOf(block, context, flow);
  const shown = fields.filter((f) => !foldsAway(block, f.field, f.setting, flow, context));
  const folded = fields.filter((f) => foldsAway(block, f.field, f.setting, flow, context));
  const outputs = outputsOf(block, context);
  const own = problems.filter((p) => p.blockId === block.id);
  const edit =
    onChange &&
    ((next: Block) => {
      onChange({ ...flow, blocks: updateBlock(flow.blocks, block.id, () => next) });
    });
  return (
    <div className={styles.inspector}>
      {edit ? (
        <Field label="Step name">
          <Input
            value={block.name}
            maxLength={60}
            onChange={(event) => {
              edit({ ...block, name: event.target.value });
            }}
          />
        </Field>
      ) : null}
      <header className={styles.inspectorHead}>
        {edit ? null : <h2>{block.name}</h2>}
        {block.type === 'step' ? (
          <span className={styles.rowPlugin}>
            {block.call.plugin}.{block.call.member}
          </span>
        ) : null}
      </header>
      {step?.description === undefined ? null : <p className={styles.muted}>{step.description}</p>}
      {own.length > 0 ? <Problems problems={own} /> : null}
      {edit ? (
        <BlockControls
          block={block}
          flow={flow}
          context={context}
          edit={edit}
          onFlow={(next, select) => {
            onChange(next);
            if (select !== undefined) onSelect?.(select);
          }}
        />
      ) : null}
      {block.type === 'if' && !edit ? (
        <Section title="Checks">
          {block.condition.items.length === 0 ? (
            <p className={styles.muted}>No checks yet: Then always runs.</p>
          ) : (
            <p className={styles.muted}>{block.condition.match === 'all' ? 'All of' : 'Any of'}</p>
          )}
          {block.condition.items.map((item, index) =>
            'op' in item ? (
              <CheckLine key={index} check={item} flow={flow} context={context} />
            ) : null,
          )}
        </Section>
      ) : null}
      {!edit &&
      (block.type === 'setVariable' ||
        block.type === 'addVariable' ||
        block.type === 'resetVariable') ? (
        <Section title="Variable">
          <p>vars.{context.variables.find((v) => v.id === block.variable)?.name ?? 'unknown'}</p>
        </Section>
      ) : null}
      {shown.length > 0 ? (
        <Section title="Settings">
          {edit ? (
            <EditFields fields={shown} block={block} flow={flow} context={context} edit={edit} />
          ) : (
            <ReadFields fields={shown} flow={flow} context={context} />
          )}
        </Section>
      ) : null}
      {folded.length > 0 ? (
        <MoreOptions>
          {edit ? (
            <EditFields fields={folded} block={block} flow={flow} context={context} edit={edit} />
          ) : (
            <ReadFields fields={folded} flow={flow} context={context} />
          )}
        </MoreOptions>
      ) : null}
      {'onFailure' in block && edit ? (
        <Field
          label={failureLabel(block)}
          {...(block.type === 'if' ? { help: IF_FAILURE_HELP } : {})}
        >
          <Select
            options={(['stop', 'continue', 'handle'] as const).map((mode) => ({
              value: mode,
              label: FAILURE_TEXT[mode],
            }))}
            value={block.onFailure.mode}
            onChange={(event) => {
              const mode = event.target.value;
              const current = block.onFailure;
              const onFailure =
                mode === 'handle'
                  ? { mode, blocks: current.mode === 'handle' ? current.blocks : [] }
                  : { mode: mode === 'continue' ? ('continue' as const) : ('stop' as const) };
              edit({ ...block, onFailure } as Block);
            }}
          />
        </Field>
      ) : null}
      {'onFailure' in block && !edit ? (
        <Section title={failureLabel(block)}>
          <p>{FAILURE_TEXT[block.onFailure.mode]}</p>
          {block.type === 'if' ? <p className={styles.muted}>{IF_FAILURE_HELP}</p> : null}
          {block.type === 'step' && block.retry !== undefined ? (
            <p className={styles.muted}>Retry up to {block.retry.times} times</p>
          ) : null}
        </Section>
      ) : null}
      {outputs.length > 0 ? (
        <Section title="Later steps can use">
          <ul className={styles.outputs}>
            {outputs.map((output) => (
              <li key={output.key}>
                <span className={styles.token}>
                  steps.{block.name}.{output.key}
                </span>{' '}
                <span className={styles.muted}>{output.type}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

/** The block with one setting changed (unset when `setting` is undefined). */
export function withSetting(block: Block, key: string, setting: Setting | undefined): Block {
  const change = (record: Readonly<Record<string, Setting>>): Record<string, Setting> =>
    Object.fromEntries([
      ...Object.entries(record).filter(([name]) => name !== key),
      ...(setting === undefined ? [] : [[key, setting] as const]),
    ]);
  switch (block.type) {
    case 'step':
      return { ...block, settings: change(block.settings) };
    case 'runSubflow':
      return { ...block, inputs: change(block.inputs) };
    case 'setVariable':
    case 'addVariable':
    case 'resetVariable':
      if (key === 'viewer') {
        if (setting !== undefined) return { ...block, viewer: setting };
        const next = { ...block };
        delete next.viewer;
        return next;
      }
      return setting === undefined ? block : { ...block, [key]: setting };
    default:
      return setting === undefined ? block : { ...block, [key]: setting };
  }
}

function EditFields({
  fields,
  block,
  flow,
  context,
  edit,
}: {
  readonly fields: readonly { key: string; field: FlowField; setting: Setting | undefined }[];
  readonly block: Block;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly edit: (block: Block) => void;
}) {
  return (
    <div className={styles.fields}>
      {fields.map(({ key, field, setting }) => (
        <SettingField
          key={`${block.id}:${key}`}
          name={field.label}
          field={field}
          setting={setting}
          flow={flow}
          context={context}
          blockId={block.id}
          {...(block.type === 'forEach' && key === 'list'
            ? { fits: (type: FlowType) => type.kind === 'list' }
            : {})}
          onChange={(next) => {
            edit(withSetting(block, key, next));
          }}
        />
      ))}
    </div>
  );
}

function ReadFields({
  fields,
  flow,
  context,
}: {
  readonly fields: readonly { key: string; field: FlowField; setting: Setting | undefined }[];
  readonly flow: Flow;
  readonly context: FlowContext;
}) {
  return (
    <dl className={styles.fields}>
      {fields.map(({ key, field, setting }) => (
        <div key={key} className={styles.field}>
          <dt>
            {field.label}{' '}
            <span className={styles.muted}>{typeLabel(field.type, field.optional)}</span>
          </dt>
          <dd>
            {setting === undefined ? (
              <span className={styles.muted}>Not set</span>
            ) : (
              <SettingValue setting={setting} type={field.type} flow={flow} context={context} />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Problems of trigger `index` (their field starts `triggers.<index>`). */
function entryProblems(problems: readonly Problem[], index: number): Problem[] {
  const at = `triggers.${String(index)}`;
  return problems.filter(
    (p) => p.blockId === undefined && (p.field === at || p.field?.startsWith(`${at}.`) === true),
  );
}

/**
 * The trigger row: the list of triggers ("Add trigger" in edit mode) and "One run at a time";
 * with one trigger also that trigger's panel. With `index`, one trigger's panel.
 */
function TriggerInspector({
  flow,
  context,
  problems,
  index,
  onChange,
  onSelect,
}: {
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly problems: readonly Problem[];
  readonly index?: number;
  readonly onChange?: (flow: Flow) => void;
  readonly onSelect?: (id: string) => void;
}) {
  if (flow.kind === 'subflow') {
    const own = problems.filter((p) => p.blockId === undefined);
    return (
      <div className={styles.inspector}>
        <header className={styles.inspectorHead}>
          <h2>Inputs</h2>
        </header>
        {own.length > 0 ? <Problems problems={own} /> : null}
        {onChange ? (
          <SubflowParams flow={flow} onChange={onChange} />
        ) : (
          <>
            <Section title="Inputs">
              <ParamList params={flow.inputs} />
            </Section>
            <Section title="Outputs">
              <ParamList params={flow.outputs} />
            </Section>
          </>
        )}
      </div>
    );
  }
  const entry = index === undefined ? undefined : flow.triggers[index];
  if (index !== undefined && entry !== undefined) {
    return (
      <div className={styles.inspector}>
        <EntryPanel
          flow={flow}
          context={context}
          problems={problems}
          index={index}
          {...(onChange ? { onChange } : {})}
          {...(onSelect ? { onSelect } : {})}
        />
      </div>
    );
  }
  const single = flow.triggers.length === 1;
  const general = problems.filter(
    (p) => p.blockId === undefined && p.field?.startsWith('triggers.') !== true,
  );
  return (
    <div className={styles.inspector}>
      {single ? (
        <EntryPanel
          flow={flow}
          context={context}
          problems={problems}
          index={0}
          {...(onChange ? { onChange } : {})}
        />
      ) : (
        <>
          <header className={styles.inspectorHead}>
            <h2>Starts when</h2>
          </header>
          <Section title="Triggers">
            <ul className={styles.outputs}>
              {flow.triggers.map((trigger, at) => (
                <li key={at}>
                  <button
                    type="button"
                    className={styles.entry}
                    onClick={() => onSelect?.(`trigger:${String(at)}`)}
                  >
                    {String(at + 1)}. {triggerLabel(trigger, context.catalog, context.variables)}
                  </button>
                  {entryProblems(problems, at).length > 0 ? (
                    <Problems problems={entryProblems(problems, at)} />
                  ) : null}
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
      {general.length > 0 ? <Problems problems={general} /> : null}
      {onChange && flow.triggers.length < MAX_TRIGGERS ? (
        <TriggerMenu
          catalog={context.catalog}
          label="Add trigger"
          onPick={(choice) => {
            const next = triggerOf(choice, context.catalog, context.variables[0]?.id);
            if (next) onChange({ ...flow, triggers: [...flow.triggers, next] });
          }}
          trigger={
            <Button size="sm" variant="ghost" icon={icons.Add} className={styles.addTrigger}>
              Add trigger
            </Button>
          }
        />
      ) : null}
      {onChange ? (
        <Checkbox
          label="One run at a time"
          checked={flow.oneAtATime}
          onCheckedChange={(oneAtATime) => {
            onChange({ ...flow, oneAtATime });
          }}
        />
      ) : (
        <p className={styles.muted}>
          {flow.oneAtATime ? 'One run at a time; later triggers wait.' : 'Runs may overlap.'}
        </p>
      )}
    </div>
  );
}

const NO_CHECKS: Condition = { match: 'all', not: false, items: [] };

/** One trigger: what it is, its filter and "Only when" checks, and what steps can use. */
const MINUTES = numberCheck({ integer: true, min: 1, max: 1440 });

/** A schedule's minutes: typed text that isn't a valid number stays in the box, not the flow. */
function ScheduleMinutes({
  minutes,
  onChange,
}: {
  readonly minutes: number;
  readonly onChange: (minutes: number) => void;
}) {
  const field = useNumberField(
    minutes,
    (next) => {
      if (next !== undefined) onChange(next);
    },
    MINUTES,
  );
  // The minutes are required: an empty box keeps the stored number and says so.
  const error = field.error ?? (field.value === undefined ? 'Enter a number' : undefined);
  return (
    <Field label="Every (minutes)" {...(error === undefined ? {} : { error })}>
      <NumberInput
        value={field.value}
        onChange={field.onChange}
        onBlur={field.commit}
        onKeyDown={field.onKeyDown}
      />
    </Field>
  );
}

function EntryPanel({
  flow,
  context,
  problems,
  index,
  onChange,
  onSelect,
}: {
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly problems: readonly Problem[];
  readonly index: number;
  readonly onChange?: (flow: Flow) => void;
  readonly onSelect?: (id: string) => void;
}) {
  const trigger = flow.triggers[index];
  if (trigger === undefined) return null;
  const found =
    trigger.type === 'event'
      ? context.catalog.triggers.find((t) => t.id === trigger.event)
      : undefined;
  const own = entryProblems(problems, index);
  const setTrigger = (next: Trigger) => {
    onChange?.({ ...flow, triggers: flow.triggers.map((t, at) => (at === index ? next : t)) });
  };
  const checkable = trigger.type === 'event' || trigger.type === 'variable';
  const onlyWhen = checkable ? trigger.onlyWhen : undefined;
  return (
    <>
      <header className={styles.inspectorHead}>
        <h2>{triggerLabel(trigger, context.catalog, context.variables)}</h2>
        {found ? <span className={styles.rowPlugin}>{found.id}</span> : null}
      </header>
      {found?.description === undefined ? null : (
        <p className={styles.muted}>{found.description}</p>
      )}
      {own.length > 0 ? <Problems problems={own} /> : null}
      {onChange && flow.triggers.length > 1 ? (
        <span className={styles.inline}>
          <Button
            size="sm"
            variant="ghost"
            icon={icons.Delete}
            onClick={() => {
              onChange(removeTrigger(flow, index));
              onSelect?.('trigger');
            }}
          >
            Remove trigger
          </Button>
        </span>
      ) : null}
      {onChange ? (
        <Field label="Starts when">
          <TriggerSelect
            catalog={context.catalog}
            choice={triggerChoice(trigger)}
            onPick={(choice) => {
              const next = triggerOf(choice, context.catalog, context.variables[0]?.id);
              if (next) setTrigger(next);
            }}
          />
        </Field>
      ) : null}
      {onChange && trigger.type === 'schedule' ? (
        <>
          <ScheduleMinutes
            minutes={trigger.everyMinutes}
            onChange={(everyMinutes) => {
              setTrigger({ ...trigger, everyMinutes });
            }}
          />
          <Checkbox
            label="Only while live (during a show, across platforms)"
            checked={trigger.onlyWhileLive}
            onCheckedChange={(onlyWhileLive) => {
              setTrigger({ ...trigger, onlyWhileLive });
            }}
          />
        </>
      ) : null}
      {onChange && trigger.type === 'variable' ? (
        <Field label="Variable">
          <Select
            options={context.variables.map((v) => ({ value: v.id, label: `vars.${v.name}` }))}
            value={trigger.variable}
            onChange={(event) => {
              setTrigger({ ...trigger, variable: event.target.value });
            }}
          />
        </Field>
      ) : null}
      {checkable ? (
        <Section title="Only when">
          {trigger.type === 'event' && found && onChange
            ? Object.entries(found.filter).map(([key, field]) => (
                <FilterField
                  key={key}
                  name={field.label}
                  type={field.type}
                  value={trigger.filter[key]}
                  onChange={(value) => {
                    const filter = Object.fromEntries(
                      Object.entries(trigger.filter).filter(([name]) => name !== key),
                    );
                    setTrigger({
                      ...trigger,
                      filter: value === undefined ? filter : { ...filter, [key]: value },
                    });
                  }}
                />
              ))
            : null}
          {trigger.type === 'event' && !onChange && Object.keys(trigger.filter).length > 0 ? (
            <dl className={styles.fields}>
              {Object.entries(trigger.filter).map(([key, fixed]) => (
                <div key={key} className={styles.field}>
                  <dt>{found?.filter[key]?.label ?? key}</dt>
                  <dd>
                    <FixedValue value={fixed} type={found?.filter[key]?.type} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {onChange ? (
            <ConditionEditor
              condition={onlyWhen ?? NO_CHECKS}
              flow={flow}
              context={context}
              blockId={undefined}
              tree={triggerValueTree(flow, context, index)}
              onChange={(condition) => {
                const next: Extract<Trigger, { type: 'event' | 'variable' }> = {
                  ...trigger,
                  onlyWhen: condition,
                };
                if (condition.items.length === 0) delete next.onlyWhen;
                setTrigger(next);
              }}
            />
          ) : onlyWhen && onlyWhen.items.length > 0 ? (
            <ConditionLines condition={onlyWhen} flow={flow} context={context} />
          ) : trigger.type === 'event' && Object.keys(trigger.filter).length > 0 ? null : (
            <p className={styles.muted}>No checks: every one starts a run.</p>
          )}
        </Section>
      ) : null}
      {found ? (
        <Section title="Steps can use">
          <p>
            <span className={styles.token}>{found.root}</span>{' '}
            <span className={styles.muted}>{found.label}</span>
          </p>
        </Section>
      ) : null}
    </>
  );
}

function ParamList({ params }: { readonly params: Flow['inputs'] }) {
  return params.length === 0 ? (
    <p className={styles.muted}>None</p>
  ) : (
    <ul className={styles.outputs}>
      {params.map((param) => (
        <li key={param.name}>
          <span className={styles.token}>{param.name}</span>{' '}
          <span className={styles.muted}>{typeLabel(paramType(param.type))}</span>
          {param.label === undefined ? null : (
            <span className={styles.muted}> ({param.label})</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A "Choose..." entry while `value` is none of the options (unset, or gone). */
function withChoose(
  options: { value: string; label: string }[],
  value: string,
): { value: string; label: string }[] {
  return options.some((option) => option.value === value)
    ? options
    : [{ value, label: 'Choose...' }, ...options];
}

function BlockControls({
  block,
  flow,
  context,
  edit,
  onFlow,
}: {
  readonly block: Block;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly edit: (block: Block) => void;
  readonly onFlow: (flow: Flow, select?: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const step =
    block.type === 'step'
      ? context.catalog.steps.find(
          (s) => s.plugin === block.call.plugin && s.member === block.call.member,
        )
      : undefined;
  return (
    <>
      {creating &&
      (block.type === 'setVariable' ||
        block.type === 'addVariable' ||
        block.type === 'resetVariable') ? (
        <VariableDialog
          defaultScope={rootsOf(flow, context).types.has('user') ? 'viewer' : 'global'}
          onCreated={(variable) => {
            const next = { ...block, variable: variable.id };
            delete next.viewer;
            edit(next);
          }}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
      <span className={styles.inline}>
        <IconButton
          size="sm"
          variant="ghost"
          icon={icons.ArrowUp}
          label="Move up"
          onClick={() => {
            onFlow({ ...flow, blocks: moveBlock(flow.blocks, block.id, -1) });
          }}
        />
        <IconButton
          size="sm"
          variant="ghost"
          icon={icons.ArrowDown}
          label="Move down"
          onClick={() => {
            onFlow({ ...flow, blocks: moveBlock(flow.blocks, block.id, 1) });
          }}
        />
        <ConfirmButton
          size="sm"
          variant="ghost"
          icon={icons.Delete}
          confirmLabel="Remove step"
          onConfirm={() => {
            onFlow({ ...flow, blocks: removeBlock(flow.blocks, block.id) }, 'trigger');
          }}
        >
          Remove
        </ConfirmButton>
      </span>
      {block.type === 'if' ? (
        <Section title="Checks">
          <ConditionEditor
            condition={block.condition}
            flow={flow}
            context={context}
            blockId={block.id}
            onChange={(condition) => {
              edit({ ...block, condition });
            }}
          />
        </Section>
      ) : null}
      {block.type === 'forEach' ? (
        <p className={styles.muted}>
          Steps inside can use <span className={styles.token}>steps.{block.name}.item</span> and{' '}
          <span className={styles.token}>.index</span>.
        </p>
      ) : null}
      {block.type === 'runSubflow' ? (
        <Field label="Subflow">
          <Select
            options={withChoose(
              context.flows
                .filter((f) => f.kind === 'subflow' && f.id !== flow.id)
                .map((f) => ({ value: f.id, label: f.name })),
              block.subflow,
            )}
            value={block.subflow}
            onChange={(event) => {
              edit({ ...block, subflow: event.target.value, inputs: {} });
            }}
          />
        </Field>
      ) : null}
      {block.type === 'setOutput' ? (
        <Field label="Output">
          <Select
            options={withChoose(
              flow.outputs.map((output) => ({ value: output.name, label: output.name })),
              block.output,
            )}
            value={block.output}
            onChange={(event) => {
              const output = flow.outputs.find((param) => param.name === event.target.value);
              edit({
                ...block,
                output: event.target.value,
                ...(output
                  ? { value: initialSetting(paramType(output.type), rootsOf(flow, context)) }
                  : {}),
              });
            }}
          />
        </Field>
      ) : null}
      {block.type === 'setVariable' ||
      block.type === 'addVariable' ||
      block.type === 'resetVariable' ? (
        <Field label="Variable">
          <Select
            options={[
              ...withChoose(
                context.variables.map((v) => ({ value: v.id, label: `vars.${v.name}` })),
                block.variable,
              ),
              { value: NEW_VARIABLE, label: 'New variable...' },
            ]}
            value={block.variable}
            onChange={(event) => {
              if (event.target.value === NEW_VARIABLE) {
                setCreating(true);
                return;
              }
              const next = { ...block, variable: event.target.value };
              delete next.viewer;
              edit(next);
            }}
          />
        </Field>
      ) : null}
      {block.type === 'step' && step?.retryable === true ? (
        <Field label="Retry">
          <Select
            options={[
              { value: '0', label: 'No retry' },
              ...[1, 2, 3, 4, 5].map((times) => ({
                value: String(times),
                label: `Retry up to ${String(times)} ${times === 1 ? 'time' : 'times'}`,
              })),
            ]}
            value={String(block.retry?.times ?? 0)}
            onChange={(event) => {
              const times = Number(event.target.value);
              const next = { ...block };
              if (times === 0) delete next.retry;
              else next.retry = { times };
              edit(next);
            }}
          />
        </Field>
      ) : null}
    </>
  );
}

const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9]*$/;
/** The variable select's "New variable..." entry. */
const NEW_VARIABLE = 'new';

function ParamEditor({
  kind,
  params,
  onChange,
}: {
  readonly kind: 'Input' | 'Output';
  readonly params: Flow['inputs'];
  readonly onChange: (params: Flow['inputs']) => void;
}) {
  const set = (index: number, param: Flow['inputs'][number] | undefined) => {
    onChange(params.flatMap((p, i) => (i !== index ? [p] : param ? [param] : [])));
  };
  return (
    <div className={styles.fields}>
      {params.map((param, index) => {
        const label = `${kind} ${String(index + 1)}`;
        return (
          <div key={index} className={styles.param} role="group" aria-label={label}>
            <span className={styles.inline}>
              <Input
                aria-label={`${label} name`}
                value={param.name}
                maxLength={40}
                onChange={(event) => {
                  set(index, { ...param, name: event.target.value });
                }}
              />
              <Select
                aria-label={`${label} type`}
                options={PARAM_TYPES.map((type) => ({
                  value: type,
                  label: typeLabel(paramType(type)),
                }))}
                value={param.type}
                onChange={(event) => {
                  const type = PARAM_TYPES.find((t) => t === event.target.value) ?? 'text';
                  set(index, { ...param, type });
                }}
              />
              <IconButton
                size="sm"
                variant="ghost"
                icon={icons.Delete}
                label={`Remove ${label.toLowerCase()}`}
                onClick={() => {
                  set(index, undefined);
                }}
              />
            </span>
            {PARAM_NAME.test(param.name) ? null : (
              <p className={styles.fieldError}>Start with a letter; letters and digits only.</p>
            )}
          </div>
        );
      })}
      <Button
        size="sm"
        icon={icons.Add}
        onClick={() => {
          onChange([
            ...params,
            { name: `${kind.toLowerCase()}${String(params.length + 1)}`, type: 'text' },
          ]);
        }}
      >
        Add {kind.toLowerCase()}
      </Button>
    </div>
  );
}

function SubflowParams({
  flow,
  onChange,
}: {
  readonly flow: Flow;
  readonly onChange: (flow: Flow) => void;
}) {
  return (
    <>
      <Section title="Inputs">
        <ParamEditor
          kind="Input"
          params={flow.inputs}
          onChange={(inputs) => {
            onChange({ ...flow, inputs });
          }}
        />
      </Section>
      <Section title="Outputs">
        <ParamEditor
          kind="Output"
          params={flow.outputs}
          onChange={(outputs) => {
            onChange({ ...flow, outputs });
          }}
        />
      </Section>
    </>
  );
}

/** The filter entry that makes a new choice value. */
const CREATE = '\u0000create';

/** Names a new choice value through the plugin's create mutation. */
function CreateDialog({
  label,
  rpc,
  onClose,
  onCreated,
}: {
  readonly label: string;
  readonly rpc: string;
  readonly onClose: () => void;
  readonly onCreated: (value: string) => void;
}) {
  const connection = useConnection();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const submit = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = (await connection.call(rpc, { name: name.trim() })) as
        { ok: true; value: string } | { ok: false; message?: string; error: { code: string } };
      if (result.ok) onCreated(result.value);
      else setProblem(result.message ?? result.error.code);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`New ${label}`}
      footer={
        <Button
          variant="primary"
          loading={busy}
          disabled={name.trim() === ''}
          onClick={() => {
            void submit();
          }}
        >
          Create
        </Button>
      }
    >
      <Field label="Name" {...(problem === undefined ? {} : { error: problem })}>
        <Input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </Field>
    </Dialog>
  );
}

/** A trigger filter field: "Any", or one fixed value. */
function FilterField({
  name,
  type,
  value,
  onChange,
}: {
  readonly name: string;
  readonly type: FlowType;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
}) {
  const choices = useChoices(type.kind === 'text' ? type.choice : undefined);
  const create = type.kind === 'text' ? type.create : undefined;
  const [creating, setCreating] = useState(false);
  let options: { value: string; label: string }[] | undefined;
  if (type.kind === 'text' && type.choice !== undefined) options = [...(choices.data ?? [])];
  else if (type.kind === 'text' && type.values !== undefined)
    options = type.values.map((v) => ({ value: v, label: v }));
  else if (type.kind === 'yesno')
    options = [
      { value: 'true', label: 'yes' },
      { value: 'false', label: 'no' },
    ];
  const current =
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';
  return (
    <>
      {creating && create !== undefined ? (
        <CreateDialog
          label={create.label}
          rpc={create.rpc}
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(value) => {
            setCreating(false);
            void choices.refetch();
            onChange(value);
          }}
        />
      ) : null}
      <Field label={`${name} is`}>
        {options ? (
          <Select
            options={[
              { value: '', label: 'Any' },
              ...(current !== '' && !options.some((o) => o.value === current)
                ? [{ value: current, label: current }]
                : []),
              ...options,
              ...(create === undefined
                ? []
                : [{ value: CREATE, label: `+ New ${create.label}...` }]),
            ]}
            value={current}
            onChange={(event) => {
              const raw = event.target.value;
              if (raw === CREATE) {
                setCreating(true);
                return;
              }
              if (raw === '') onChange(undefined);
              else onChange(type.kind === 'yesno' ? raw === 'true' : raw);
            }}
          />
        ) : (
          <Input
            placeholder="Any"
            value={current}
            onChange={(event) => {
              const raw = event.target.value;
              if (raw === '') onChange(undefined);
              else onChange(type.kind === 'number' ? Number(raw) : raw);
            }}
          />
        )}
      </Field>
    </>
  );
}
