import { ArrowBack, Wand } from '../icons/icons.generated.ts';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  FORMAT_ARITY,
  formatsFor,
  parseExpr,
  printExpr,
  type FormatName,
  type Literal,
  type PathExpr,
} from '@petalbot/flows';
import { useChoices } from '../host.ts';
import {
  filterTree,
  fitsType,
  typeLabel,
  type Fits,
  type ValueGroup,
  type ValueInput,
  type ValueNode,
} from '../values/values.ts';
import { ExpandChevron } from './ExpandChevron.tsx';
import { Button } from './Button.tsx';
import { IconButton } from './IconButton.tsx';
import { Input, Select } from './Input.tsx';
import { Popover } from './Popover.tsx';
import styles from './ValuePicker.module.css';

/** A format chosen in the picker's format step, with its arguments. */
export interface PickedFormat {
  readonly name: FormatName;
  readonly args: readonly (string | number)[];
}

export interface ValuePickerProps {
  readonly groups: readonly ValueGroup[];
  /** Only values that fit are offered. */
  readonly type: Fits;
  /** The picked stored expression, and the format chosen in the format step (if any). */
  readonly onPick: (expr: string, format?: PickedFormat) => void;
  readonly trigger: ReactElement;
  /** How an expression reads (step and variable names instead of ids). */
  readonly display: (expr: string) => string;
  /** Opens right away (after "Use a value" with nothing to bind). */
  readonly defaultOpen?: boolean;
  /** Offer a Format button on rows whose type has formats (where a template is typed). */
  readonly formats?: boolean;
  /** The popover's accessible name. Default "Values". */
  readonly label?: string;
  /** When it closes and would focus the trigger again; preventDefault to focus elsewhere. */
  readonly onCloseAutoFocus?: (event: Event) => void;
}

/** How each format changes a value, shown next to its name. */
const EXAMPLES: Readonly<Record<FormatName, string>> = {
  number: '1,234',
  duration: '2m 5s',
  plural: '1 sub / 2 subs',
  upper: 'ABC',
  lower: 'abc',
  date: '25 Oct 2026',
  datetime: '25 Oct 2026, 21:30',
  relative: 'in 25m',
};

/** A searchable, typed tree of the values a field can use. */
export function ValuePicker({
  groups,
  type,
  onPick,
  trigger,
  display,
  defaultOpen = false,
  formats = false,
  label = 'Values',
  onCloseAutoFocus,
}: ValuePickerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [search, setSearch] = useState('');
  const [formatting, setFormatting] = useState<ValueNode | undefined>(undefined);
  const [asking, setAsking] = useState<ValueNode | undefined>(undefined);
  // The button that opened the format or input step gets focus back on Back.
  const opener = useRef<HTMLElement | null>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (formatting !== undefined || asking !== undefined || !returning.current) return;
    returning.current = false;
    opener.current?.focus();
  }, [formatting, asking]);
  const fitting = filterTree(groups, type);
  const close = () => {
    setOpen(false);
    setSearch('');
    setFormatting(undefined);
    setAsking(undefined);
  };
  const pick = (expr: string, format?: PickedFormat) => {
    close();
    onPick(expr, format);
  };
  const onFormat = formats
    ? (node: ValueNode, button: HTMLElement) => {
        opener.current = button;
        setFormatting(node);
      }
    : undefined;
  const onInputs = (node: ValueNode, button: HTMLElement) => {
    opener.current = button;
    setAsking(node);
  };
  const back = () => {
    // From a format opened in the input step: back to that step, its inputs kept.
    if (formatting !== undefined && asking !== undefined) {
      setFormatting(undefined);
      return;
    }
    returning.current = true;
    setFormatting(undefined);
    setAsking(undefined);
  };
  const query = search.trim().toLowerCase();
  return (
    <Popover
      trigger={trigger}
      label={label}
      {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
      align="start"
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else close();
      }}
    >
      {formatting === undefined ? null : (
        <FormatStep
          node={formatting}
          shown={display(formatting.expr)}
          onBack={back}
          onPick={(format) => {
            pick(formatting.expr, format);
          }}
        />
      )}
      {asking === undefined ? null : (
        <InputStep
          hidden={formatting !== undefined}
          node={asking}
          groups={groups}
          display={display}
          onBack={back}
          onPick={(expr) => {
            pick(expr);
          }}
          onFormat={
            formats && formatsFor(asking.type).length > 0
              ? (expr) => {
                  setFormatting({ ...asking, expr });
                }
              : undefined
          }
        />
      )}
      <div className={styles.picker} hidden={formatting !== undefined || asking !== undefined}>
        <Input
          aria-label="Search values"
          placeholder="Search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
        {fitting.length === 0 ? (
          <p className={styles.muted}>
            Nothing here fits{typeof type === 'function' ? '' : ` (${typeLabel(type)})`}.
          </p>
        ) : null}
        {query === '' ? (
          fitting.map((group) => (
            <section key={group.label} aria-label={group.label} className={styles.pickerGroup}>
              <h4>{group.label}</h4>
              <ul role="tree" aria-label={group.label} className={styles.tree}>
                {group.nodes.map((node) => (
                  <TreeNode
                    key={node.expr}
                    node={node}
                    type={type}
                    onPick={pick}
                    onFormat={onFormat}
                    onInputs={onInputs}
                    display={display}
                  />
                ))}
              </ul>
            </section>
          ))
        ) : (
          <ul className={styles.tree} aria-label="Matching values">
            {flatten(fitting)
              .filter(
                (node) =>
                  fitsType(node.type, type) && display(node.expr).toLowerCase().includes(query),
              )
              .map((node) => (
                <li key={node.expr} className={styles.treeRow}>
                  <PickButton
                    node={node}
                    label={display(node.expr)}
                    onPick={pick}
                    onInputs={onInputs}
                  />
                  <FormatButton node={node} label={display(node.expr)} onFormat={onFormat} />
                </li>
              ))}
          </ul>
        )}
      </div>
    </Popover>
  );
}

function flatten(groups: readonly ValueGroup[]): ValueNode[] {
  const all: ValueNode[] = [];
  const walk = (nodes: readonly ValueNode[]) => {
    for (const node of nodes) {
      all.push(node);
      walk(node.children);
    }
  };
  for (const group of groups) walk(group.nodes);
  return all;
}

function PickButton({
  node,
  label,
  onPick,
  onInputs,
}: {
  readonly node: ValueNode;
  readonly label: string;
  readonly onPick: (expr: string, format?: PickedFormat) => void;
  readonly onInputs: (node: ValueNode, button: HTMLElement) => void;
}) {
  const inputs = node.inputs ?? [];
  return (
    <button
      type="button"
      className={styles.pick}
      onClick={(event) => {
        if (inputs.length > 0) onInputs(node, event.currentTarget);
        else onPick(node.expr);
      }}
    >
      <span className={styles.pickKey}>{inputs.length > 0 ? `${label}...` : label}</span>{' '}
      {inputs.length > 0 ? (
        <>
          <span className={styles.pickNote}>
            {inputs.map((input) => input.label).join(', ')}
          </span>{' '}
        </>
      ) : null}
      <span className={styles.muted}>{node.typeName ?? typeLabel(node.type, node.optional)}</span>
      {node.note === undefined ? null : <span className={styles.pickNote}> {node.note}</span>}
    </button>
  );
}

/** The Format button of a row whose type has formats (only when the picker offers them). */
function FormatButton({
  node,
  label,
  onFormat,
}: {
  readonly node: ValueNode;
  readonly label: string;
  readonly onFormat: ((node: ValueNode, button: HTMLElement) => void) | undefined;
}) {
  // A value with inputs is formatted from its input step.
  if (onFormat === undefined || node.inputs !== undefined || formatsFor(node.type).length === 0)
    return null;
  return (
    <IconButton
      label={`Format ${label}`}
      icon={Wand}
      size="sm"
      variant="ghost"
      onClick={(event) => {
        onFormat(node, event.currentTarget);
      }}
    />
  );
}

/** The formats that fit a value; `plural` asks for its two words first. */
function FormatStep({
  node,
  shown,
  onBack,
  onPick,
}: {
  readonly node: ValueNode;
  readonly shown: string;
  readonly onBack: () => void;
  readonly onPick: (format: PickedFormat) => void;
}) {
  const [asking, setAsking] = useState<FormatName | undefined>(undefined);
  const [one, setOne] = useState('');
  const [other, setOther] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (asking !== undefined) first.current?.focus();
  }, [asking]);
  return (
    <div className={styles.picker}>
      <div className={styles.formatHead}>
        <IconButton label="Back" icon={ArrowBack} size="sm" variant="ghost" onClick={onBack} />
        <h4 ref={heading} tabIndex={-1}>
          Format {shown}
        </h4>
      </div>
      <ul className={styles.tree}>
        {formatsFor(node.type).map((name) => (
          <li key={name}>
            <button
              type="button"
              className={styles.pick}
              aria-pressed={FORMAT_ARITY[name] > 0 ? asking === name : undefined}
              onClick={() => {
                if (FORMAT_ARITY[name] === 0) onPick({ name, args: [] });
                else setAsking(name);
              }}
            >
              <span className={styles.pickKey}>{name}</span>{' '}
              <span className={styles.muted}>{EXAMPLES[name]}</span>
            </button>
          </li>
        ))}
      </ul>
      {asking === undefined ? null : (
        <form
          className={styles.formatArgs}
          onSubmit={(event) => {
            event.preventDefault();
            // React events cross the popover's portal: keep this from submitting an outer form.
            event.stopPropagation();
            if (one !== '' && other !== '') onPick({ name: asking, args: [one, other] });
          }}
        >
          <Input
            ref={first}
            aria-label="One"
            placeholder="One"
            value={one}
            onChange={(event) => {
              setOne(event.target.value);
            }}
          />
          <Input
            aria-label="Other"
            placeholder="Other"
            value={other}
            onChange={(event) => {
              setOther(event.target.value);
            }}
          />
          <Button type="submit" size="sm" variant="primary" disabled={one === '' || other === ''}>
            Insert
          </Button>
        </form>
      )}
    </div>
  );
}

function TreeNode({
  node,
  type,
  onPick,
  onFormat,
  onInputs,
  display,
}: {
  readonly node: ValueNode;
  readonly type: Fits;
  readonly onPick: (expr: string, format?: PickedFormat) => void;
  readonly onFormat: ((node: ValueNode, button: HTMLElement) => void) | undefined;
  readonly onInputs: (node: ValueNode, button: HTMLElement) => void;
  readonly display: (expr: string) => string;
}) {
  const [expanded, setExpanded] = useState(false);
  const fits = fitsType(node.type, type);
  const hasChildren = node.children.length > 0;
  return (
    <li
      role="treeitem"
      aria-label={display(node.expr)}
      aria-expanded={hasChildren ? expanded : undefined}
      aria-selected={false}
      className={styles.treeItem}
    >
      <span className={styles.treeRow}>
        {hasChildren ? (
          <button
            type="button"
            className={styles.expand}
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.key}`}
            onClick={() => {
              setExpanded(!expanded);
            }}
          >
            <ExpandChevron open={expanded} />
          </button>
        ) : (
          <span className={styles.expandSpace} aria-hidden />
        )}
        {fits ? (
          <>
            <PickButton node={node} label={node.key} onPick={onPick} onInputs={onInputs} />
            <FormatButton node={node} label={node.key} onFormat={onFormat} />
          </>
        ) : (
          <button
            type="button"
            className={styles.pick}
            data-parent
            onClick={() => {
              setExpanded(!expanded);
            }}
          >
            <span className={styles.pickKey}>{node.key}</span>{' '}
            <span className={styles.muted}>
              {node.typeName ?? typeLabel(node.type, node.optional)}
            </span>
          </button>
        )}
      </span>
      {expanded && hasChildren ? (
        <ul role="group" className={styles.tree}>
          {node.children.map((child) => (
            <TreeNode
              key={child.expr}
              node={child}
              type={type}
              onPick={onPick}
              onFormat={onFormat}
              onInputs={onInputs}
              display={display}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** The value an input row holds: an expression, a choice's label, or '' (none, the default). */
type Chosen = Readonly<Record<string, string>>;

/** The node's expression with the chosen inputs that differ from their start as arguments. */
function withInputs(node: ValueNode, chosen: Chosen): string {
  const parsed = parseExpr(node.expr);
  if (!parsed.ok || parsed.expr.kind !== 'path') return node.expr;
  const args: Record<string, PathExpr | Literal> = { ...parsed.expr.args };
  for (const input of node.inputs ?? []) {
    const value = chosen[input.name] ?? '';
    if (value === '' || value === (input.initial ?? '')) continue;
    if (isChoice(input)) {
      args[input.name] = { kind: 'literal', value };
      continue;
    }
    // The candidate is an expression of its own: parsed, never split by hand.
    const picked = parseExpr(value);
    if (picked.ok && picked.expr.kind === 'path') {
      args[input.name] = { kind: 'path', path: picked.expr.path, args: {}, formats: [] };
    }
  }
  return printExpr({ ...parsed.expr, args });
}

const isChoice = (input: ValueInput): boolean =>
  input.type.kind === 'text' && input.type.choice !== undefined;

/** Asks for a value's inputs, one row each, before inserting it. */
function InputStep({
  hidden,
  node,
  groups,
  display,
  onBack,
  onPick,
  onFormat,
}: {
  /** While its Format step shows: kept, so Back returns to the chosen inputs. */
  readonly hidden: boolean;
  readonly node: ValueNode;
  readonly groups: readonly ValueGroup[];
  readonly display: (expr: string) => string;
  readonly onBack: () => void;
  readonly onPick: (expr: string) => void;
  readonly onFormat: ((expr: string) => void) | undefined;
}) {
  const inputs = node.inputs ?? [];
  const [chosen, setChosen] = useState<Chosen>(() =>
    Object.fromEntries(inputs.map((input) => [input.name, input.initial ?? ''])),
  );
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!hidden) heading.current?.focus();
  }, [hidden]);
  const missing = inputs.some((input) => !input.optional && (chosen[input.name] ?? '') === '');
  const choose = (name: string, value: string) => {
    setChosen({ ...chosen, [name]: value });
  };
  return (
    <form
      className={styles.picker}
      hidden={hidden}
      onSubmit={(event) => {
        event.preventDefault();
        // React events cross the popover's portal: keep this from submitting an outer form.
        event.stopPropagation();
        if (!missing) onPick(withInputs(node, chosen));
      }}
    >
      <div className={styles.formatHead}>
        <IconButton label="Back" icon={ArrowBack} size="sm" variant="ghost" onClick={onBack} />
        <h4 ref={heading} tabIndex={-1}>
          {node.label ?? display(node.expr)}
        </h4>
      </div>
      {inputs.map((input) =>
        isChoice(input) ? (
          <ChoiceRow
            key={input.name}
            input={input}
            value={chosen[input.name] ?? ''}
            onChange={(value) => {
              choose(input.name, value);
            }}
          />
        ) : (
          <ValueRow
            key={input.name}
            input={input}
            groups={groups}
            display={display}
            value={chosen[input.name] ?? ''}
            onChange={(value) => {
              choose(input.name, value);
            }}
          />
        ),
      )}
      <div className={styles.inputActions}>
        {onFormat === undefined ? null : (
          <Button
            size="sm"
            disabled={missing}
            onClick={() => {
              onFormat(withInputs(node, chosen));
            }}
          >
            Format...
          </Button>
        )}
        <Button type="submit" size="sm" variant="primary" disabled={missing}>
          Insert
        </Button>
      </div>
    </form>
  );
}

/** One input filled with a value of the flow (viewers, connections, ...). */
function ValueRow({
  input,
  groups,
  display,
  value,
  onChange,
}: {
  readonly input: ValueInput;
  readonly groups: readonly ValueGroup[];
  readonly display: (expr: string) => string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  // By group (the select shows their labels); a path a shortcut stands for shows once, as the
  // shortcut.
  const all = groups.flatMap((group) =>
    flatten([group]).map((node) => ({ node, group: group.label })),
  );
  const shortened = new Set(all.flatMap(({ node }) => node.shortcutFor ?? []));
  const fitting = all.filter(
    ({ node }) =>
      node.inputs === undefined && fitsType(node.type, input.type) && !shortened.has(node.expr),
  );
  const candidates = fitting.map(({ node }) => node.expr);
  const options = fitting.map(({ node, group }) => ({
    value: node.expr,
    label: display(node.expr),
    group,
  }));
  if (input.initial !== undefined && !candidates.includes(input.initial)) {
    candidates.unshift(input.initial);
    options.unshift({ value: input.initial, label: display(input.initial), group: '' });
  }
  const empty = input.optional ? 'None' : `Pick a ${typeLabel(input.type)}`;
  if (candidates.length === 0 && !input.optional) {
    return (
      <div className={styles.inputRow}>
        <span>{input.label}</span>
        <span
          className={styles.muted}
        >{`This flow has no ${typeLabel(input.type)} to use here.`}</span>
      </div>
    );
  }
  return (
    <label className={styles.inputRow}>
      <span>{input.label}</span>
      <Select
        aria-label={input.label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        options={[
          { value: '', label: empty },
          ...options.map((option) =>
            option.group === '' ? { value: option.value, label: option.label } : option,
          ),
        ]}
      />
    </label>
  );
}

/** One input filled from a plugin's choices (currencies, counters): written by its label. */
function ChoiceRow({
  input,
  value,
  onChange,
}: {
  readonly input: ValueInput;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const choices = useChoices(input.type.kind === 'text' ? input.type.choice : undefined);
  // Hidden options (an archived currency) are only for showing stored values.
  const labels = (choices.data ?? [])
    .filter((choice) => choice.hidden !== true)
    .map((choice) => choice.label);
  const empty = input.optional ? 'Default' : `Pick a ${input.label.toLowerCase()}`;
  return (
    <label className={styles.inputRow}>
      <span>{input.label}</span>
      <Select
        aria-label={input.label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        options={[{ value: '', label: empty }, ...labels.map((label) => ({ value: label, label }))]}
      />
    </label>
  );
}
