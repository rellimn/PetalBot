/**
 * A component's slots and modes as a form. Renaming a slot (on leaving its name field) rewrites
 * the markup's templates and the CSS's `--<name>`; conditions and bindings keep working because
 * they use slot ids. Modes are listed in the order their conditions are tried.
 */
import { useState } from 'react';
import { Button, Field, Input, Select } from '@petalbot/ui-sdk';
import {
  LIMITS,
  MODE_OPERATORS,
  SlotName,
  renameSlot,
  type Check,
  type ComponentBody,
  type Mode,
  type ModeOperator,
  type Slot,
} from '../component/index.ts';
import styles from '../panel.module.css';

const OPERATOR_LABELS: Readonly<Record<ModeOperator, string>> = {
  equals: 'is',
  atLeast: 'is at least',
  atMost: 'is at most',
  greaterThan: 'is more than',
  lessThan: 'is less than',
  contains: 'contains',
  startsWith: 'starts with',
  multipleOf: 'is a multiple of',
  isSet: 'is set',
};
const OPERATOR_OPTIONS = MODE_OPERATORS.map((op) => ({ value: op, label: OPERATOR_LABELS[op] }));

const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

/** A slot name not used yet: value, value2, ... */
function freeName(slots: readonly Slot[], base: string): string {
  const names = new Set(slots.map((slot) => slot.name));
  let name = base;
  for (let n = 2; names.has(name); n += 1) name = `${base}${String(n)}`;
  return name;
}

function SlotRow({
  slot,
  position,
  draft,
  onChange,
}: {
  readonly slot: Slot;
  readonly position: number;
  readonly draft: ComponentBody;
  readonly onChange: (next: ComponentBody) => void;
}) {
  const [name, setName] = useState(slot.name);
  const [error, setError] = useState<string | undefined>(undefined);
  // Discard or a rename elsewhere changes the slot: the field follows.
  const [known, setKnown] = useState(slot.name);
  if (slot.name !== known) {
    setKnown(slot.name);
    setName(slot.name);
    setError(undefined);
  }
  const label = `Slot ${String(position + 1)}`;
  const commit = () => {
    if (name === slot.name) return;
    const parsed = SlotName.safeParse(name);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Not a valid name');
      return;
    }
    if (draft.slots.some((other) => other.id !== slot.id && other.name === name)) {
      setError('Another slot has this name');
      return;
    }
    onChange(renameSlot(draft, slot.id, name));
  };
  const update = (patch: Partial<Slot>) => {
    onChange({
      ...draft,
      slots: draft.slots.map((other) => (other.id === slot.id ? { ...other, ...patch } : other)),
    });
  };
  return (
    <div className={styles.pair}>
      <Field label={`${label} name`} {...(error === undefined ? {} : { error })}>
        <Input
          value={name}
          maxLength={30}
          onChange={(event) => {
            setName(event.target.value);
            setError(undefined);
          }}
          onBlur={commit}
        />
      </Field>
      <Field label={`${label} type`}>
        <Select
          options={[
            { value: 'number', label: 'Number' },
            { value: 'text', label: 'Text' },
          ]}
          value={slot.type}
          onChange={(event) => {
            update({ type: event.target.value as Slot['type'] });
          }}
        />
      </Field>
      <div className={styles.actions}>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onChange({ ...draft, slots: draft.slots.filter((other) => other.id !== slot.id) });
          }}
        >
          Remove slot
        </Button>
      </div>
    </div>
  );
}

function CheckRow({
  check,
  label,
  slots,
  onChange,
  onRemove,
}: {
  readonly check: Check;
  readonly label: string;
  readonly slots: readonly Slot[];
  readonly onChange: (next: Check) => void;
  readonly onRemove: () => void;
}) {
  const slotOptions = slots.map((slot) => ({ value: slot.id, label: slot.name }));
  if (!slots.some((slot) => slot.id === check.slot)) {
    slotOptions.push({ value: check.slot, label: 'Removed slot' });
  }
  const right = check.right;
  const side = right !== undefined && 'slot' in right ? 'slot' : 'value';
  return (
    <div className={styles.pair}>
      <Field label={`${label} slot`}>
        <Select
          options={slotOptions}
          value={check.slot}
          onChange={(event) => {
            onChange({ ...check, slot: event.target.value });
          }}
        />
      </Field>
      <Field label={`${label} comparison`}>
        <Select
          options={OPERATOR_OPTIONS}
          value={check.op}
          onChange={(event) => {
            const op = event.target.value as ModeOperator;
            onChange(
              op === 'isSet'
                ? { slot: check.slot, op }
                : { ...check, op, right: check.right ?? { value: '' } },
            );
          }}
        />
      </Field>
      {check.op === 'isSet' ? null : (
        <>
          <Field label={`${label} compared with`}>
            <Select
              options={[
                { value: 'slot', label: 'a slot' },
                { value: 'value', label: 'a value' },
              ]}
              value={side}
              onChange={(event) => {
                onChange({
                  ...check,
                  right:
                    event.target.value === 'slot'
                      ? { slot: slots[0]?.id ?? check.slot }
                      : { value: '' },
                });
              }}
            />
          </Field>
          {right !== undefined && 'slot' in right ? (
            <Field label={`${label} other slot`}>
              <Select
                options={slotOptions}
                value={right.slot}
                onChange={(event) => {
                  onChange({ ...check, right: { slot: event.target.value } });
                }}
              />
            </Field>
          ) : (
            <Field label={`${label} value`}>
              <Input
                value={right?.value ?? ''}
                maxLength={LIMITS.value}
                onChange={(event) => {
                  onChange({ ...check, right: { value: event.target.value } });
                }}
              />
            </Field>
          )}
        </>
      )}
      <div className={styles.actions}>
        <Button size="sm" variant="ghost" onClick={onRemove}>
          Remove condition
        </Button>
      </div>
    </div>
  );
}

function ModeRow({
  mode,
  position,
  draft,
  onChange,
}: {
  readonly mode: Mode;
  readonly position: number;
  readonly draft: ComponentBody;
  readonly onChange: (next: ComponentBody) => void;
}) {
  const label = `Mode ${String(position + 1)}`;
  const setModes = (modes: readonly Mode[], defaultMode = draft.defaultMode) => {
    onChange({ ...draft, modes: [...modes], defaultMode });
  };
  const replace = (next: Mode) => {
    // Renaming the default mode keeps it the default.
    const renamed = draft.defaultMode === mode.name ? next.name : draft.defaultMode;
    setModes(
      draft.modes.map((other, index) => (index === position ? next : other)),
      renamed,
    );
  };
  const move = (by: number) => {
    const modes = [...draft.modes];
    const [moved] = modes.splice(position, 1);
    if (moved === undefined) return;
    modes.splice(position + by, 0, moved);
    setModes(modes);
  };
  const firstSlot = draft.slots[0]?.id;
  return (
    <fieldset className={styles.look}>
      <legend>{mode.name === '' ? label : mode.name}</legend>
      <Field label={`${label} name`}>
        <Input
          value={mode.name}
          maxLength={30}
          onChange={(event) => {
            replace({ ...mode, name: event.target.value });
          }}
        />
      </Field>
      {mode.when.length === 0 ? (
        <p className={styles.usage}>
          {mode.name === draft.defaultMode ? 'The default mode' : 'Only when a flow switches to it'}
        </p>
      ) : (
        mode.when.map((check, index) => (
          <CheckRow
            key={index}
            check={check}
            label={`${label} condition ${String(index + 1)}`}
            slots={draft.slots}
            onChange={(next) => {
              replace({ ...mode, when: mode.when.map((c, i) => (i === index ? next : c)) });
            }}
            onRemove={() => {
              replace({ ...mode, when: mode.when.filter((_, i) => i !== index) });
            }}
          />
        ))
      )}
      <div className={styles.actions}>
        {firstSlot === undefined || mode.when.length >= LIMITS.checks ? null : (
          <Button
            size="sm"
            onClick={() => {
              replace({
                ...mode,
                when: [...mode.when, { slot: firstSlot, op: 'atLeast', right: { value: '' } }],
              });
            }}
          >
            Add condition
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={position === 0}
          onClick={() => {
            move(-1);
          }}
        >
          Up
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={position === draft.modes.length - 1}
          onClick={() => {
            move(1);
          }}
        >
          Down
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={draft.modes.length === 1}
          onClick={() => {
            const modes = draft.modes.filter((_, index) => index !== position);
            setModes(
              modes,
              mode.name === draft.defaultMode ? (modes[0]?.name ?? '') : draft.defaultMode,
            );
          }}
        >
          Remove mode
        </Button>
      </div>
    </fieldset>
  );
}

export function SlotsModesForm({
  draft,
  onChange,
}: {
  readonly draft: ComponentBody;
  readonly onChange: (next: ComponentBody) => void;
}) {
  return (
    <div className={styles.form}>
      <h3 className={styles.heading}>Slots</h3>
      {draft.slots.map((slot, position) => (
        <SlotRow key={slot.id} slot={slot} position={position} draft={draft} onChange={onChange} />
      ))}
      {draft.slots.length >= LIMITS.slots ? null : (
        <div className={styles.actions}>
          <Button
            size="sm"
            onClick={() => {
              onChange({
                ...draft,
                slots: [
                  ...draft.slots,
                  { id: newId(), name: freeName(draft.slots, 'value'), type: 'number', sample: '' },
                ],
              });
            }}
          >
            Add slot
          </Button>
        </div>
      )}
      <h3 className={styles.heading}>Modes</h3>
      <Field label="Default mode">
        <Select
          options={draft.modes.map((mode) => ({ value: mode.name, label: mode.name }))}
          value={draft.defaultMode}
          onChange={(event) => {
            onChange({ ...draft, defaultMode: event.target.value });
          }}
        />
      </Field>
      {draft.modes.map((mode, position) => (
        <ModeRow key={position} mode={mode} position={position} draft={draft} onChange={onChange} />
      ))}
      {draft.modes.length >= LIMITS.modes ? null : (
        <div className={styles.actions}>
          <Button
            size="sm"
            onClick={() => {
              const names = new Set(draft.modes.map((mode) => mode.name));
              let name = 'mode';
              for (let n = 2; names.has(name); n += 1) name = `mode ${String(n)}`;
              onChange({ ...draft, modes: [...draft.modes, { name, when: [] }] });
            }}
          >
            Add mode
          </Button>
        </div>
      )}
    </div>
  );
}
