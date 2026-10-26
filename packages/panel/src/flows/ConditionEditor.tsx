import { Plus, Trash2 } from 'lucide-react';
import {
  OPERATORS_BY_KIND,
  rootsOf,
  type Check,
  type Condition,
  type Flow,
  type FlowContext,
  type FlowType,
  type Operator,
  type Setting,
} from '@petalbot/flows';
import { Button, IconButton, Input, Select, ValuePicker, type ValueGroup } from '@petalbot/ui-sdk';
import { OPERATOR_LABELS } from './Canvas.tsx';
import { SettingField } from './SettingField.tsx';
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

const isCheck = (item: Check | Condition): item is Check => 'op' in item;

const TEXT: FlowType = { kind: 'text' };

/** The type the right side is checked against (as the checker does). */
function rightType(op: Operator, left: FlowType | undefined): FlowType {
  if (op === 'contains' && left?.kind === 'list') return left.of;
  if (op === 'contains' || op === 'startsWith' || op === 'matches') return TEXT;
  if (left?.kind === 'number') return { kind: 'number', integer: false };
  return left ?? TEXT;
}

const needsRight = (op: Operator) => op !== 'isSet' && op !== 'isTrue';

/** Times read "is before" / "is after"; everything else as the operator says. */
function operatorLabel(op: Operator, left: FlowType | undefined): string {
  if (left?.kind === 'time' && op === 'lessThan') return 'is before';
  if (left?.kind === 'time' && op === 'greaterThan') return 'is after';
  return OPERATOR_LABELS[op];
}

function rightDefault(op: Operator, left: FlowType | undefined): Setting {
  if (op === 'matches') return { kind: 'fixed', value: '' };
  const type = rightType(op, left);
  if (type.kind === 'number') return { kind: 'fixed', value: 0 };
  if (type.kind === 'yesno') return { kind: 'fixed', value: true };
  if (type.kind === 'time') return { kind: 'value', expr: 'now', ifMissing: 'stop' };
  return { kind: 'text', template: '' };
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
              icon={Trash2}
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
          icon={Plus}
          onClick={() => {
            onChange({ ...condition, items: [...condition.items, newCheck()] });
          }}
        >
          Add check
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={Plus}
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
          icon={Trash2}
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
