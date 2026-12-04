import { useRef, useState, type ReactNode } from 'react';
import {
  MAX_TRIGGERS,
  paramType,
  type Condition,
  type Flow,
  type FlowContext,
  type Problem,
  type Trigger,
} from '@petalbot/flows';
import {
  IconButton,
  icons,
  Menu,
  Select,
  Tag,
  Toggletip,
  typeLabel,
  type MenuItem,
} from '@petalbot/ui-sdk';
import { useMenuOpens } from './BlockMenu.tsx';
import { FixedValue, Line, Marker, Pills, Problems, valueView } from './BlockView.tsx';
import { removeTrigger } from './blocks.ts';
import { ConditionBlock } from './ConditionBlock.tsx';
import { newCheck } from './conditions.ts';
import { OpenFrame, SelectLine } from './LineEditor.tsx';
import { triggerLines, type TriggerLine } from './lines.ts';
import { triggerChoice, triggerOf } from './NewFlowDialog.tsx';
import { lineId, useRoving, type OpenLine } from './open-line.ts';
import { FilterField, ParamLine, ScheduleMinutes } from './TriggerFields.tsx';
import { TriggerMenu } from './TriggerMenu.tsx';
import { pluginName, triggerLabel, triggersLabel, triggerValueTree } from './values.ts';
import styles from './flows.module.css';

type Checkable = Extract<Trigger, { type: 'event' | 'variable' }>;

/** What the trigger block takes from the canvas (its props, see `CanvasProps`). */
export interface TriggerBlockProps {
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly problems: readonly Problem[];
  readonly selected?: string | undefined;
  readonly onSelect?: ((id: string) => void) | undefined;
  readonly onLine?: ((target: string, key: string) => void) | undefined;
  readonly open?: OpenLine | undefined;
  readonly onClose?: ((by: 'escape' | 'outside') => void) | undefined;
  readonly onChange?: ((flow: Flow) => void) | undefined;
  /** Extra content under the trigger (the runs page shows the trigger values). */
  readonly start?: ReactNode;
}

type CanvasProps = TriggerBlockProps;

const isTriggerTarget = (target: string | undefined): boolean =>
  target === 'trigger' || (target?.startsWith('trigger:') ?? false);

/** The trigger block: one or more triggers with their lines and checks, or a subflow's inputs. */
export function TriggerBlock(props: CanvasProps) {
  const { flow, context, problems, selected, onSelect } = props;
  const ref = useRef<HTMLDivElement>(null);
  const roving = useRoving(ref);
  const flowProblems = problems.filter((p) => p.blockId === undefined);
  const isSelected = isTriggerTarget(selected);
  const editing = props.onChange !== undefined;
  const several = flow.triggers.length > 1;
  const subflow = flow.kind === 'subflow';
  const tags = subflow
    ? []
    : [
        ...(flow.oneAtATime ? ['one run at a time'] : []),
        ...new Set(flow.triggers.flatMap((entry) => triggerLines(entry, context).tags)),
      ];
  const name = subflow
    ? 'Inputs'
    : triggersLabel(flow.triggers, context.catalog, context.variables);
  const only = flow.triggers[0];
  return (
    <div
      ref={ref}
      className={styles.block}
      data-selected={isSelected || undefined}
      data-block="trigger"
      onKeyDown={roving.onKeyDown}
    >
      <div className={styles.blockHead}>
        <Marker kind="trigger" />
        <button
          type="button"
          className={styles.blockName}
          aria-pressed={selected === 'trigger'}
          data-rove="name"
          onClick={() => onSelect?.('trigger')}
        >
          {name}
        </button>
        {isSelected && !several && only !== undefined && !subflow ? (
          <TriggerInfo trigger={only} context={context} />
        ) : null}
        {tags.length === 0 && !(editing && isSelected) ? null : (
          <span className={styles.headEnd}>
            {tags.map((tag) => (
              <Tag key={tag} variant="outline">
                {tag}
              </Tag>
            ))}
            {editing && isSelected ? (
              subflow ? (
                <SubflowMenu {...props} />
              ) : (
                <TriggerMenuButton {...props} index={several ? undefined : 0} label={name} />
              )
            ) : null}
          </span>
        )}
      </div>
      {subflow ? (
        <SubflowLines {...props} />
      ) : (
        <div className={styles.lines}>
          {flow.triggers.map((entry, index) => {
            const target = several ? `trigger:${String(index)}` : 'trigger';
            const own = <TriggerEntry key={target} {...props} index={index} target={target} />;
            if (!several) return own;
            const label = triggerLabel(entry, context.catalog, context.variables);
            return (
              <div key={target} className={styles.triggerEntry}>
                <div className={styles.triggerHead}>
                  <button
                    type="button"
                    className={styles.triggerName}
                    aria-label={`Trigger ${String(index + 1)}: ${label}`}
                    aria-pressed={selected === target}
                    data-rove={target}
                    onClick={() => onSelect?.(target)}
                  >
                    {label}
                  </button>
                  {selected === target ? <TriggerInfo trigger={entry} context={context} /> : null}
                  {editing && isSelected ? (
                    <span className={styles.headEnd}>
                      <TriggerMenuButton {...props} index={index} label={label} />
                    </span>
                  ) : null}
                </div>
                {own}
              </div>
            );
          })}
        </div>
      )}
      {flowProblems.length > 0 ? <Problems problems={flowProblems} /> : null}
      {props.start === undefined ? null : <div className={styles.traceDetail}>{props.start}</div>}
    </div>
  );
}

/** The (i) of a trigger: its description and its plugin. */
function TriggerInfo({
  trigger,
  context,
}: {
  readonly trigger: Trigger;
  readonly context: FlowContext;
}) {
  if (trigger.type !== 'event') return null;
  const found = context.catalog.triggers.find((t) => t.id === trigger.event);
  if (found === undefined) return null;
  return (
    <Toggletip label={`About ${found.label}`}>
      {found.description === undefined ? null : <>{found.description} </>}
      From {pluginName(context.catalog, found.plugin)}.
    </Toggletip>
  );
}

/** The flow with trigger `index` replaced. */
const withTrigger = (flow: Flow, index: number, trigger: Trigger): Flow => ({
  ...flow,
  triggers: flow.triggers.map((t, at) => (at === index ? trigger : t)),
});

/** A trigger's line key for the open line: filters as `filter:<key>`. */
const keyOf = (trigger: Trigger, line: TriggerLine): string =>
  trigger.type === 'event' ? `filter:${line.key}` : line.key;

/** One trigger's lines and its "Only when". */
function TriggerEntry(props: CanvasProps & { readonly index: number; readonly target: string }) {
  const { flow, context, index, target, selected, onLine, onChange, onClose } = props;
  const entry = flow.triggers[index];
  if (entry === undefined) return null;
  const openKey = props.open?.target === target ? props.open.key : undefined;
  const { shown, hidden } = triggerLines(entry, context);
  // A hidden filter opened through More settings shows at its place while it is open.
  const revealed = hidden.filter((line) => keyOf(entry, line) === openKey);
  const order = [...shown, ...hidden].map((line) => line.key);
  const lines =
    revealed.length === 0
      ? shown
      : [...shown, ...revealed].toSorted((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  const plain = valueView(flow, context, undefined);
  const set = (next: Trigger) => {
    onChange?.(withTrigger(flow, index, next));
  };
  const close = (by: 'escape' | 'outside') => onClose?.(by);
  const nodes: ReactNode[] = lines.map((line) => {
    const key = keyOf(entry, line);
    if (key === openKey && onChange !== undefined) {
      return (
        <OpenFrame key={`${target}:${key}`} onClose={close}>
          <TriggerLineField trigger={entry} line={line} context={context} onChange={set} />
        </OpenFrame>
      );
    }
    return (
      <Line
        key={key}
        label={line.label}
        id={lineId({ target, key })}
        onClick={
          onLine === undefined
            ? undefined
            : () => {
                onLine(target, key);
              }
        }
      >
        {entry.type === 'variable' ? (
          <Pills text={`{vars.#${String(line.value)}}`} view={plain} />
        ) : (
          <FixedValue value={line.value} type={line.type} />
        )}
      </Line>
    );
  });
  const checkable = entry.type === 'event' || entry.type === 'variable';
  const onlyWhen = checkable ? entry.onlyWhen : undefined;
  const editingChecks =
    onChange !== undefined &&
    (selected === target || (target === 'trigger' && isTriggerTarget(selected)));
  if (checkable && onlyWhen !== undefined && (onlyWhen.items.length > 0 || editingChecks)) {
    nodes.push(
      <ConditionBlock
        key="onlyWhen"
        condition={onlyWhen}
        flow={flow}
        context={context}
        blockId={undefined}
        tree={triggerValueTree(flow, context, index)}
        lead="Only when"
        target={target}
        editing={editingChecks}
        open={openKey?.startsWith('check:') === true ? openKey.slice('check:'.length) : undefined}
        onOpen={
          onLine === undefined
            ? undefined
            : (path) => {
                onLine(target, `check:${path}`);
              }
        }
        onClose={close}
        onChange={(condition: Condition) => {
          const next: Checkable = { ...entry, onlyWhen: condition };
          if (condition.items.length === 0) delete next.onlyWhen;
          set(next);
        }}
      />,
    );
  }
  if (nodes.length === 0) return null;
  return props.flow.triggers.length > 1 ? (
    <div className={styles.lines}>{nodes}</div>
  ) : (
    <>{nodes}</>
  );
}

/** An open trigger line: a filter ("Command is"), the schedule's minutes, the variable. */
function TriggerLineField({
  trigger,
  line,
  context,
  onChange,
}: {
  readonly trigger: Trigger;
  readonly line: TriggerLine;
  readonly context: FlowContext;
  readonly onChange: (trigger: Trigger) => void;
}) {
  if (trigger.type === 'event') {
    const field = context.catalog.triggers.find((t) => t.id === trigger.event)?.filter[line.key];
    if (field === undefined) return null;
    return (
      <div role="group" aria-label={`${field.label} is`}>
        <FilterField
          name={field.label}
          type={field.type}
          value={trigger.filter[line.key]}
          onChange={(value) => {
            const filter = Object.fromEntries(
              Object.entries(trigger.filter).filter(([name]) => name !== line.key),
            );
            onChange({
              ...trigger,
              filter: value === undefined ? filter : { ...filter, [line.key]: value },
            });
          }}
        />
      </div>
    );
  }
  if (trigger.type === 'schedule') {
    return (
      <div role="group" aria-label="Every (minutes)">
        <ScheduleMinutes
          minutes={trigger.everyMinutes}
          onChange={(everyMinutes) => {
            onChange({ ...trigger, everyMinutes });
          }}
        />
      </div>
    );
  }
  if (trigger.type === 'variable') {
    return (
      <SelectLine label="Variable">
        <Select
          aria-label="Variable"
          options={context.variables.map((v) => ({ value: v.id, label: v.name }))}
          value={trigger.variable}
          onChange={(event) => {
            onChange({ ...trigger, variable: event.target.value });
          }}
        />
      </SelectLine>
    );
  }
  return null;
}

/**
 * A trigger's "...": with `index` one trigger's items (Change trigger..., Remove with several,
 * More settings, Add Only when, Only while live); without it the block's own items for several
 * triggers. One trigger: both in one menu.
 */
function TriggerMenuButton(
  props: CanvasProps & { readonly index: number | undefined; readonly label: string },
) {
  const { flow, context, index, label, onChange, onLine, onSelect, onClose } = props;
  const button = useRef<HTMLButtonElement>(null);
  const opens = useMenuOpens();
  const [picking, setPicking] = useState<'change' | 'add' | undefined>(undefined);
  if (onChange === undefined) return null;
  const several = flow.triggers.length > 1;
  const entry = index === undefined ? undefined : flow.triggers[index];
  const target = several ? `trigger:${String(index ?? 0)}` : 'trigger';
  const items: MenuItem[] = [];
  if (entry !== undefined && index !== undefined) {
    items.push({
      label: 'Change trigger...',
      onSelect: () => {
        opens.mark();
        setPicking('change');
      },
    });
  }
  if (index === undefined || !several) {
    if (flow.triggers.length < MAX_TRIGGERS) {
      items.push({
        label: 'Add trigger...',
        onSelect: () => {
          opens.mark();
          setPicking('add');
        },
      });
    }
  }
  if (entry !== undefined && index !== undefined) {
    if (several) {
      items.push({
        label: 'Remove',
        onSelect: () => {
          onClose?.('outside');
          onChange(removeTrigger(flow, index));
          onSelect?.('trigger');
        },
      });
    }
    const { hidden } = triggerLines(entry, context);
    if (hidden.length > 0) {
      items.push({
        label: 'More settings',
        items: hidden.map((line): MenuItem => ({
          label: line.label,
          ...(line.type === undefined ? {} : { note: typeLabel(line.type) }),
          onSelect: () => {
            opens.mark();
            onLine?.(target, keyOf(entry, line));
          },
        })),
      });
    }
    if ((entry.type === 'event' || entry.type === 'variable') && entry.onlyWhen === undefined) {
      items.push({
        label: 'Add Only when',
        onSelect: () => {
          onChange(
            withTrigger(flow, index, {
              ...entry,
              onlyWhen: { match: 'all', not: false, items: [newCheck()] },
            }),
          );
          opens.mark();
          onLine?.(target, 'check:0');
        },
      });
    }
  }
  if (index === undefined || !several) {
    items.push({
      label: 'One run at a time',
      checked: flow.oneAtATime,
      onSelect: () => {
        onChange({ ...flow, oneAtATime: !flow.oneAtATime });
      },
    });
  }
  if (entry?.type === 'schedule' && index !== undefined) {
    items.push({
      label: 'Only while live',
      checked: entry.onlyWhileLive,
      onSelect: () => {
        onChange(withTrigger(flow, index, { ...entry, onlyWhileLive: !entry.onlyWhileLive }));
      },
    });
  }
  const exclude = new Set(flow.triggers.map(triggerChoice));
  return (
    <>
      <Menu
        label={`More actions for ${label}`}
        items={items}
        onCloseAutoFocus={opens.onCloseAutoFocus}
        trigger={
          <IconButton
            ref={button}
            size="sm"
            label={`More actions for ${label}`}
            icon={icons.More}
          />
        }
      />
      <TriggerMenu
        catalog={context.catalog}
        label={picking === 'add' ? 'Add trigger' : 'Starts when'}
        anchor={button}
        open={picking !== undefined}
        onOpenChange={(open) => {
          if (!open) setPicking(undefined);
        }}
        {...(picking === 'add' ? { exclude } : {})}
        {...(picking === 'change' && entry !== undefined ? { current: triggerChoice(entry) } : {})}
        onPick={(choice) => {
          const next = triggerOf(choice, context.catalog, context.variables[0]?.id);
          if (next === undefined) return;
          if (picking === 'add') {
            onChange({ ...flow, triggers: [...flow.triggers, next] });
          } else if (index !== undefined) {
            onClose?.('outside');
            onChange(withTrigger(flow, index, next));
          }
        }}
      />
    </>
  );
}

/** A subflow's block: its inputs, then its outputs, each a line that opens in place. */
function SubflowLines(props: CanvasProps) {
  const { flow, onLine, onChange, onClose } = props;
  const openKey = props.open?.target === 'trigger' ? props.open.key : undefined;
  const params = (kind: 'in' | 'out') => {
    const list = kind === 'in' ? flow.inputs : flow.outputs;
    return list.map((param, index) => {
      const key = `param:${kind}:${String(index)}`;
      if (key === openKey && onChange !== undefined) {
        const label = `${kind === 'in' ? 'Input' : 'Output'} ${String(index + 1)}`;
        return (
          <OpenFrame key={key} onClose={(by) => onClose?.(by)}>
            <ParamLine
              label={label}
              kind={kind === 'in' ? 'input' : 'output'}
              param={param}
              onChange={(next) => {
                const changed = list.flatMap((p, at) =>
                  at !== index ? [p] : next === undefined ? [] : [next],
                );
                if (next === undefined) onClose?.('outside');
                onChange(
                  kind === 'in' ? { ...flow, inputs: changed } : { ...flow, outputs: changed },
                );
              }}
            />
          </OpenFrame>
        );
      }
      return (
        <Line
          key={key}
          label={param.name}
          id={lineId({ target: 'trigger', key })}
          onClick={
            onLine === undefined
              ? undefined
              : () => {
                  onLine('trigger', key);
                }
          }
        >
          <span className={styles.muted}>{typeLabel(paramType(param.type))}</span>
        </Line>
      );
    });
  };
  const inputs = params('in');
  const outputs = params('out');
  if (inputs.length === 0 && outputs.length === 0) return null;
  return (
    <div className={styles.lines}>
      {inputs}
      {outputs.length === 0 ? null : <p className={styles.subHeading}>Outputs</p>}
      {outputs}
    </div>
  );
}

/** The subflow block's "...": Add input, Add output (the new one opens). */
function SubflowMenu(props: CanvasProps) {
  const { flow, onChange, onLine } = props;
  const opens = useMenuOpens();
  if (onChange === undefined) return null;
  const add = (kind: 'in' | 'out') => {
    const list = kind === 'in' ? flow.inputs : flow.outputs;
    const param = {
      name: `${kind === 'in' ? 'input' : 'output'}${String(list.length + 1)}`,
      type: 'text' as const,
    };
    onChange(
      kind === 'in'
        ? { ...flow, inputs: [...flow.inputs, param] }
        : { ...flow, outputs: [...flow.outputs, param] },
    );
    opens.mark();
    onLine?.('trigger', `param:${kind}:${String(list.length)}`);
  };
  return (
    <Menu
      label="More actions for Inputs"
      onCloseAutoFocus={opens.onCloseAutoFocus}
      items={[
        {
          label: 'Add input',
          onSelect: () => {
            add('in');
          },
        },
        {
          label: 'Add output',
          onSelect: () => {
            add('out');
          },
        },
      ]}
    />
  );
}
