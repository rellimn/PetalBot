import {
  OPERATORS_BY_KIND,
  rootsOf,
  type Check,
  type Condition,
  type Flow,
  type FlowContext,
  type FlowField,
  type Operator,
  type Setting,
} from '@petalbot/flows';
import {
  icons,
  Button,
  IconButton,
  Input,
  Menu,
  SegmentedControl,
  Select,
  ValuePicker,
  type MenuItem,
  type ValueGroup,
} from '@petalbot/ui-sdk';
import { CheckLine, valueView, type ValueView } from './BlockView.tsx';
import {
  flatten,
  hasNestedGroups,
  isCheck,
  needsRight,
  operatorLabel,
  pathText,
  rightDefault,
  rightType,
  setItemAt,
  turnIntoGroup,
  type ConditionPath,
} from './conditions.ts';
import { OpenFrame } from './LineEditor.tsx';
import { lineId } from './open-line.ts';
import { SettingField, ValueEditor } from './SettingField.tsx';
import { displayExpr, settingType, shortcutFor, valueTree } from './values.ts';
import styles from './flows.module.css';

interface EditorProps {
  readonly flow: Flow;
  readonly context: FlowContext;
  /** The If block; undefined for a trigger's "Only when". */
  readonly blockId: string | undefined;
  /** The values offered instead of the block's (an "Only when" offers its trigger's). */
  readonly tree?: readonly ValueGroup[];
}

/** The checks of an If: match all or any, checks and nested groups. */
export function ConditionEditor({
  condition,
  onChange,
  label = 'Check',
  ...props
}: EditorProps & {
  readonly condition: Condition;
  readonly onChange: (condition: Condition) => void;
  readonly label?: string;
}) {
  const setItem = (index: number, item: Check | Condition | undefined) => {
    const items = condition.items.flatMap((current, i) =>
      i !== index ? [current] : item === undefined ? [] : [item],
    );
    onChange({ ...condition, items });
  };
  const firstRoot =
    props.tree === undefined
      ? [...rootsOf(props.flow, props.context).types.keys()][0]
      : props.tree[0]?.nodes[0]?.expr;
  const newCheck = (): Check =>
    firstRoot === undefined
      ? { left: { kind: 'fixed', value: '' }, op: 'isSet', not: false }
      : { left: { kind: 'value', expr: firstRoot, ifMissing: 'stop' }, op: 'isSet', not: false };
  return (
    <div className={styles.condition}>
      <Select
        aria-label="Match"
        options={[
          { value: 'all', label: 'all of' },
          { value: 'any', label: 'any of' },
        ]}
        value={condition.match}
        onChange={(event) => {
          onChange({ ...condition, match: event.target.value === 'any' ? 'any' : 'all' });
        }}
      />
      {condition.items.map((item, index) => {
        const name = `${label} ${String(index + 1)}`;
        return isCheck(item) ? (
          <CheckEditor
            key={index}
            name={name}
            check={item}
            onChange={(next) => {
              setItem(index, next);
            }}
            {...props}
          />
        ) : (
          <div key={index} className={styles.group} role="group" aria-label={`${name} (group)`}>
            <ConditionEditor
              condition={item}
              label={name}
              onChange={(next) => {
                setItem(index, next);
              }}
              {...props}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={icons.Delete}
              onClick={() => {
                setItem(index, undefined);
              }}
            >
              Remove group
            </Button>
          </div>
        );
      })}
      <span className={styles.inline}>
        <Button
          size="sm"
          icon={icons.Add}
          onClick={() => {
            onChange({ ...condition, items: [...condition.items, newCheck()] });
          }}
        >
          Add check
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={icons.Add}
          onClick={() => {
            onChange({
              ...condition,
              items: [...condition.items, { match: 'any', not: false, items: [newCheck()] }],
            });
          }}
        >
          Add group
        </Button>
      </span>
    </div>
  );
}

function CheckEditor({
  name,
  check,
  onChange,
  flow,
  context,
  blockId,
  tree,
}: EditorProps & {
  readonly name: string;
  readonly check: Check;
  readonly onChange: (check: Check | undefined) => void;
}) {
  const left = settingType(check.left, flow, context, blockId, tree);
  const operators = OPERATORS_BY_KIND[left?.kind ?? 'text'] ?? ['isSet'];
  const display = (expr: string) => displayExpr(expr, flow, context);
  const withOp = (op: Operator, not: boolean, leftType = left): Check => {
    const base = { left: check.left, op, not };
    if (!needsRight(op)) return base;
    const keep = (op === 'matches') === (check.op === 'matches') ? check.right : undefined;
    return { ...base, right: keep ?? rightDefault(op, leftType) };
  };
  return (
    <div className={styles.check} role="group" aria-label={name}>
      <div className={styles.checkRow}>
        <ValuePicker
          groups={tree ?? valueTree(flow, context, blockId)}
          type={() => true}
          display={display}
          onPick={(expr) => {
            const picked: Setting = {
              kind: 'value',
              expr: shortcutFor(expr, flow, context),
              ifMissing: 'stop',
            };
            const type = settingType(picked, flow, context, blockId, tree);
            const allowed = OPERATORS_BY_KIND[type?.kind ?? 'text'] ?? ['isSet'];
            const op = allowed.includes(check.op) ? check.op : (allowed[0] ?? 'isSet');
            const next = { ...withOp(op, check.not, type), left: picked };
            onChange(
              op === check.op && type?.kind === left?.kind ? { ...check, left: picked } : next,
            );
          }}
          trigger={
            <button
              type="button"
              className={styles.valueButton}
              aria-label={`${name}: choose a value`}
            >
              {check.left.kind === 'value' ? (
                <span className={styles.token}>{display(check.left.expr)}</span>
              ) : (
                <span className={styles.muted}>Choose a value</span>
              )}
            </button>
          }
        />
        <Select
          aria-label="Operator"
          options={operators.flatMap((op) => [
            { value: op, label: operatorLabel(op, left) },
            { value: `not:${op}`, label: `not ${operatorLabel(op, left)}` },
          ])}
          value={check.not ? `not:${check.op}` : check.op}
          onChange={(event) => {
            const raw = event.target.value;
            const not = raw.startsWith('not:');
            const op = (not ? raw.slice(4) : raw) as Operator;
            onChange(withOp(op, not));
          }}
        />
        <IconButton
          size="sm"
          variant="ghost"
          icon={icons.Delete}
          label={`Remove ${name.toLowerCase()}`}
          onClick={() => {
            onChange(undefined);
          }}
        />
      </div>
      {needsRight(check.op) && check.op === 'matches' ? (
        <Input
          aria-label="compare with"
          placeholder="Pattern"
          value={
            check.right?.kind === 'fixed' && typeof check.right.value === 'string'
              ? check.right.value
              : ''
          }
          onChange={(event) => {
            onChange({ ...check, right: { kind: 'fixed', value: event.target.value } });
          }}
        />
      ) : null}
      {needsRight(check.op) && check.op !== 'matches' ? (
        <SettingField
          key={check.op}
          name="compare with"
          field={{ type: rightType(check.op, left), optional: false, label: 'Compare with' }}
          setting={check.right}
          flow={flow}
          context={context}
          blockId={blockId}
          {...(tree === undefined ? {} : { tree })}
          onChange={(right) => {
            if (right !== undefined) {
              onChange({ ...check, right });
              return;
            }
            const next = { ...check };
            delete next.right;
            onChange(next);
          }}
        />
      ) : null}
    </div>
  );
}

export interface ConditionBlockProps {
  readonly condition: Condition;
  readonly flow: Flow;
  readonly context: FlowContext;
  /** The If block; undefined for a trigger's "Only when". */
  readonly blockId: string | undefined;
  /** The trigger's values for "Only when". */
  readonly tree?: readonly ValueGroup[] | undefined;
  /** Names the list ("Only when"). */
  readonly lead?: string | undefined;
  /** The block id (or `trigger`, `trigger:<index>`) the check lines belong to. */
  readonly target: string;
  /** The selected block in edit mode: the all | any sentence, Add check, open rows. */
  readonly editing: boolean;
  /** The open check's path (`'1.0'`), when one of these is open. */
  readonly open: string | undefined;
  /** A check line was clicked (or added): open it. Without it check lines are plain. */
  readonly onOpen?: ((path: string) => void) | undefined;
  readonly onClose: (by: 'escape' | 'outside') => void;
  readonly onChange: (condition: Condition) => void;
}

/** One-based names for paths: `[1, 0]` -> `'2.1'`. */
const pathName = (path: ConditionPath): string => path.map((index) => String(index + 1)).join('.');

/** A check that needs its value picked: nothing is stored yet. */
const newCheck = (): Check => ({ left: { kind: 'fixed', value: '' }, op: 'isSet', not: false });

const MATCH_OPTIONS = [
  { value: 'all', label: 'all' },
  { value: 'any', label: 'any' },
] as const;

/**
 * The checks of an If (or a trigger's "Only when") in the block: read as lines; on the selected
 * block in edit mode with the all | any sentence, Add check / Add group and one open check row.
 */
export function ConditionBlock(props: ConditionBlockProps) {
  const { condition, flow, context, blockId, tree, lead, editing, onOpen, onChange } = props;
  const view: ValueView = {
    ...valueView(flow, context, blockId),
    ...(tree === undefined ? {} : { groups: tree }),
    typeOf: (setting) => settingType(setting, flow, context, blockId, tree),
  };
  if (!editing) {
    if (condition.items.length === 0) return null;
    return (
      <ConditionRead
        condition={condition}
        view={view}
        lead={lead}
        base={[]}
        target={props.target}
        onOpen={onOpen}
      />
    );
  }
  const add = (item: Check | Condition, open: ConditionPath) => {
    onChange({ ...condition, items: [...condition.items, item] });
    onOpen?.(pathText(open));
  };
  const at = condition.items.length;
  return (
    <div className={styles.lines}>
      <div className={styles.sentence}>
        <span className={styles.lineKey}>{lead ?? 'Passes when'}</span>
        <SegmentedControl
          label="Match"
          options={MATCH_OPTIONS}
          value={condition.match}
          onChange={(match) => {
            onChange({ ...condition, match });
          }}
        />
        <span className={styles.lineKey}>of these are true</span>
      </div>
      <div className={styles.checks}>
        {condition.items.map((item, index) =>
          isCheck(item) ? (
            <CheckItem key={index} {...props} view={view} check={item} path={[index]} />
          ) : (
            <GroupItem key={index} {...props} view={view} group={item} path={[index]} />
          ),
        )}
        <span className={styles.inline}>
          <Button
            size="sm"
            variant="ghost"
            icon={icons.Add}
            onClick={() => {
              add(newCheck(), [at]);
            }}
          >
            Add check
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={icons.Add}
            onClick={() => {
              add({ match: 'any', not: false, items: [newCheck()] }, [at, 0]);
            }}
          >
            Add group
          </Button>
        </span>
      </div>
    </div>
  );
}

type ItemProps = ConditionBlockProps & { readonly view: ValueView; readonly path: ConditionPath };

/** Read lines: "all of" / "any of", one check per line, groups indented. */
function ConditionRead({
  condition,
  view,
  lead,
  base,
  target,
  onOpen,
}: {
  readonly condition: Condition;
  readonly view: ValueView;
  readonly lead: string | undefined;
  readonly base: ConditionPath;
  readonly target: string;
  readonly onOpen: ((path: string) => void) | undefined;
}) {
  const match = `${condition.not ? 'not ' : ''}${condition.match === 'all' ? 'all of' : 'any of'}`;
  return (
    <div className={styles.lines}>
      <p className={styles.line}>
        <span className={styles.lineKey}>{lead === undefined ? match : `${lead}, ${match}:`}</span>
      </p>
      <div className={styles.checks}>
        {condition.items.map((item, index) => {
          const path = [...base, index];
          return isCheck(item) ? (
            <CheckLine
              key={index}
              check={item}
              view={view}
              id={lineId({ target, key: `check:${pathText(path)}` })}
              onClick={
                onOpen === undefined
                  ? undefined
                  : () => {
                      onOpen(pathText(path));
                    }
              }
            />
          ) : (
            <ConditionRead
              key={index}
              condition={item}
              view={view}
              lead={undefined}
              base={path}
              target={target}
              onOpen={onOpen}
            />
          );
        })}
      </div>
    </div>
  );
}

/** A check: its line, or its open row. */
function CheckItem(props: ItemProps & { readonly check: Check }) {
  const { check, path, view, open, onOpen } = props;
  if (open === pathText(path)) return <CheckRow {...props} />;
  return (
    <CheckLine
      check={check}
      view={view}
      id={lineId({ target: props.target, key: `check:${pathText(path)}` })}
      onClick={
        onOpen === undefined
          ? undefined
          : () => {
              onOpen(pathText(path));
            }
      }
    />
  );
}

/** A group: a bracket with its own all | any switch and "...", its checks and Add check. */
function GroupItem(props: ItemProps & { readonly group: Condition }) {
  const { group, path, view, condition, onChange, onOpen, onClose } = props;
  const name = pathName(path);
  const set = (next: Condition) => {
    onChange(setItemAt(condition, path, next));
  };
  const items: MenuItem[] = [
    {
      label: 'Not',
      checked: group.not,
      onSelect: () => {
        set({ ...group, not: !group.not });
      },
    },
    ...(hasNestedGroups(group)
      ? [
          {
            label: 'Flatten',
            onSelect: () => {
              onChange(flatten(condition, path));
            },
          },
        ]
      : []),
    {
      label: 'Remove group',
      onSelect: () => {
        onClose('outside');
        onChange(setItemAt(condition, path, undefined));
      },
    },
  ];
  return (
    <div className={styles.checkGroup}>
      <div className={styles.sentence}>
        {group.not ? <span className={styles.lineKey}>not</span> : null}
        <SegmentedControl
          label={`Match of group ${name}`}
          options={MATCH_OPTIONS}
          value={group.match}
          onChange={(match) => {
            set({ ...group, match });
          }}
        />
        <span className={styles.lineKey}>of these</span>
        <span className={styles.sentenceEnd}>
          <Menu label={`More actions for group ${name}`} items={items} />
        </span>
      </div>
      {group.items.map((item, index) =>
        isCheck(item) ? (
          <CheckItem key={index} {...props} view={view} check={item} path={[...path, index]} />
        ) : (
          <ConditionRead
            key={index}
            condition={item}
            view={view}
            lead={undefined}
            base={[...path, index]}
            target={props.target}
            onOpen={onOpen}
          />
        ),
      )}
      {hasNestedGroups(group) ? (
        <p className={styles.warningText}>Groups inside groups can&apos;t be edited here.</p>
      ) : null}
      <span className={styles.inline}>
        <Button
          size="sm"
          variant="ghost"
          icon={icons.Add}
          onClick={() => {
            set({ ...group, items: [...group.items, newCheck()] });
            onOpen?.(pathText([...path, group.items.length]));
          }}
        >
          Add check
        </Button>
      </span>
    </div>
  );
}

const ANY_VALUE: FlowField = {
  type: { kind: 'unsupported', why: 'any value' },
  optional: false,
  label: 'Value',
};

/** The open check: its value, operator, comparison and "..." (Not, Turn into group, Remove). */
function CheckRow({
  check,
  path,
  condition,
  flow,
  context,
  blockId,
  tree,
  view,
  onOpen,
  onClose,
  onChange,
}: ItemProps & { readonly check: Check }) {
  const name = `Check ${pathName(path)}`;
  const left = view.typeOf(check.left);
  const operators = OPERATORS_BY_KIND[left?.kind ?? 'text'] ?? ['isSet'];
  const set = (next: Check | undefined) => {
    onChange(setItemAt(condition, path, next));
  };
  const withOp = (op: Operator, leftType = left): Check => {
    const base = { left: check.left, op, not: check.not };
    if (!needsRight(op)) return base;
    const keep = (op === 'matches') === (check.op === 'matches') ? check.right : undefined;
    return { ...base, right: keep ?? rightDefault(op, leftType) };
  };
  const items: MenuItem[] = [
    {
      label: 'Not',
      checked: check.not,
      onSelect: () => {
        set({ ...check, not: !check.not });
      },
    },
    ...(path.length === 1
      ? [
          {
            label: 'Turn into group',
            onSelect: () => {
              onChange(turnIntoGroup(condition, path[0] ?? 0));
              onOpen?.(pathText([...path, 0]));
            },
          },
        ]
      : []),
    {
      label: 'Remove',
      onSelect: () => {
        onClose('outside');
        set(undefined);
      },
    },
  ];
  return (
    <OpenFrame onClose={onClose}>
      <div className={styles.openCheck} role="group" aria-label={name}>
        <div className={styles.openCheckMain}>
          <ValueEditor
            name={name}
            field={ANY_VALUE}
            setting={check.left.kind === 'value' ? check.left : undefined}
            fits={() => true}
            flow={flow}
            context={context}
            blockId={blockId}
            {...(tree === undefined ? {} : { tree })}
            onChange={(picked) => {
              if (picked === undefined) {
                set({ left: { kind: 'fixed', value: '' }, op: 'isSet', not: check.not });
                return;
              }
              const type = settingType(picked, flow, context, blockId, tree);
              const allowed = OPERATORS_BY_KIND[type?.kind ?? 'text'] ?? ['isSet'];
              const op = allowed.includes(check.op) ? check.op : (allowed[0] ?? 'isSet');
              set(
                op === check.op && type?.kind === left?.kind
                  ? { ...check, left: picked }
                  : { ...withOp(op, type), left: picked },
              );
            }}
          />
          <Select
            aria-label="Operator"
            options={operators.map((op) => ({ value: op, label: operatorLabel(op, left) }))}
            value={check.op}
            onChange={(event) => {
              set(withOp(event.target.value as Operator));
            }}
          />
          <span className={styles.sentenceEnd}>
            <Menu label={`More actions for ${name}`} items={items} />
          </span>
        </div>
        {needsRight(check.op) && check.op === 'matches' ? (
          <Input
            aria-label="Compare with"
            placeholder="Pattern"
            value={
              check.right?.kind === 'fixed' && typeof check.right.value === 'string'
                ? check.right.value
                : ''
            }
            onChange={(event) => {
              set({ ...check, right: { kind: 'fixed', value: event.target.value } });
            }}
          />
        ) : null}
        {needsRight(check.op) && check.op !== 'matches' ? (
          <SettingField
            key={check.op}
            name="Compare with"
            field={{ type: rightType(check.op, left), optional: false, label: 'Compare with' }}
            setting={check.right}
            flow={flow}
            context={context}
            blockId={blockId}
            {...(tree === undefined ? {} : { tree })}
            onChange={(right) => {
              if (right !== undefined) {
                set({ ...check, right });
                return;
              }
              const next = { ...check };
              delete next.right;
              set(next);
            }}
          />
        ) : null}
      </div>
    </OpenFrame>
  );
}
