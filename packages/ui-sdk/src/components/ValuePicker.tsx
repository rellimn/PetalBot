import { ArrowLeft, ChevronDown, ChevronRight, Wand } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { FORMAT_ARITY, formatsFor, type FormatName } from '@petalbot/flows';
import {
  filterTree,
  fitsType,
  typeLabel,
  type Fits,
  type ValueGroup,
  type ValueNode,
} from '../values/values.ts';
import { Button } from './Button.tsx';
import { IconButton } from './IconButton.tsx';
import { Input } from './Input.tsx';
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
}: ValuePickerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [search, setSearch] = useState('');
  const [formatting, setFormatting] = useState<ValueNode | undefined>(undefined);
  // The Format button that opened the format step gets focus back on Back.
  const opener = useRef<HTMLElement | null>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (formatting !== undefined || !returning.current) return;
    returning.current = false;
    opener.current?.focus();
  }, [formatting]);
  const fitting = filterTree(groups, type);
  const close = () => {
    setOpen(false);
    setSearch('');
    setFormatting(undefined);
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
  const query = search.trim().toLowerCase();
  return (
    <Popover
      trigger={trigger}
      label="Values"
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
          onBack={() => {
            returning.current = true;
            setFormatting(undefined);
          }}
          onPick={(format) => {
            pick(formatting.expr, format);
          }}
        />
      )}
      <div className={styles.picker} hidden={formatting !== undefined}>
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
                  <PickButton node={node} label={display(node.expr)} onPick={pick} />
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
}: {
  readonly node: ValueNode;
  readonly label: string;
  readonly onPick: (expr: string, format?: PickedFormat) => void;
}) {
  return (
    <button
      type="button"
      className={styles.pick}
      onClick={() => {
        onPick(node.expr);
      }}
    >
      <span className={styles.pickKey}>{label}</span>{' '}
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
  if (onFormat === undefined || formatsFor(node.type).length === 0) return null;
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
        <IconButton label="Back" icon={ArrowLeft} size="sm" variant="ghost" onClick={onBack} />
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
  display,
}: {
  readonly node: ValueNode;
  readonly type: Fits;
  readonly onPick: (expr: string, format?: PickedFormat) => void;
  readonly onFormat: ((node: ValueNode, button: HTMLElement) => void) | undefined;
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
            {expanded ? (
              <ChevronDown size={14} aria-hidden />
            ) : (
              <ChevronRight size={14} aria-hidden />
            )}
          </button>
        ) : (
          <span className={styles.expandSpace} aria-hidden />
        )}
        {fits ? (
          <>
            <PickButton node={node} label={node.key} onPick={onPick} />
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
              display={display}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
