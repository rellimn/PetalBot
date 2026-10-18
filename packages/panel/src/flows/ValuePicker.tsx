import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Input, Popover } from '@petalbot/ui-sdk';
import {
  filterTree,
  fitsType,
  typeLabel,
  type Fits,
  type ValueGroup,
  type ValueNode,
} from './values.ts';
import styles from './flows.module.css';

export interface ValuePickerProps {
  readonly groups: readonly ValueGroup[];
  /** Only values that fit are offered. */
  readonly type: Fits;
  readonly onPick: (expr: string) => void;
  readonly trigger: ReactElement;
  /** How an expression reads (step and variable names instead of ids). */
  readonly display: (expr: string) => string;
  /** Opens right away (after "Use a value" with nothing to bind). */
  readonly defaultOpen?: boolean;
}

/** A searchable, typed tree of the values a field can use. */
export function ValuePicker({
  groups,
  type,
  onPick,
  trigger,
  display,
  defaultOpen = false,
}: ValuePickerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [search, setSearch] = useState('');
  const fitting = filterTree(groups, type);
  const pick = (expr: string) => {
    setOpen(false);
    setSearch('');
    onPick(expr);
  };
  const query = search.trim().toLowerCase();
  return (
    <Popover
      trigger={trigger}
      label="Values"
      align="start"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
    >
      <div className={styles.picker}>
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
                <li key={node.expr}>
                  <PickButton node={node} label={display(node.expr)} onPick={pick} />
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
  readonly onPick: (expr: string) => void;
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

function TreeNode({
  node,
  type,
  onPick,
  display,
}: {
  readonly node: ValueNode;
  readonly type: Fits;
  readonly onPick: (expr: string) => void;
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
          <PickButton node={node} label={node.key} onPick={onPick} />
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
            <TreeNode key={child.expr} node={child} type={type} onPick={onPick} display={display} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
