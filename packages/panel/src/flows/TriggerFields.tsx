import { useState } from 'react';
import { PARAM_TYPES, paramType, type Flow, type FlowType } from '@petalbot/flows';
import {
  icons,
  Button,
  Dialog,
  Field,
  Input,
  NumberInput,
  Select,
  typeLabel,
  useConnection,
} from '@petalbot/ui-sdk';
import { useChoices } from '@petalbot/ui-sdk/host';
import { errorText } from '../plugins/actions.tsx';
import { numberCheck, useNumberField } from './numbers.ts';
import styles from './flows.module.css';

const MINUTES = numberCheck({ integer: true, min: 1, max: 1440 });

/** A schedule's minutes: typed text that isn't a valid number stays in the box, not the flow. */
export function ScheduleMinutes({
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
    // An empty box keeps the stored number and says so.
    { required: true },
  );
  const error = field.error;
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

/** The filter entry that makes a new choice value. */
const CREATE = '\u0000create';

/** Names a new choice value through the plugin's create mutation. */
export function CreateDialog({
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
export function FilterField({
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

export const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9]*$/;

/** A subflow input or output, open in its line: name, type and Remove. */
export function ParamLine({
  label,
  kind,
  param,
  onChange,
}: {
  /** "Input 1", "Output 2". */
  readonly label: string;
  readonly kind: 'input' | 'output';
  readonly param: Flow['inputs'][number];
  /** The changed param; undefined removes it. */
  readonly onChange: (param: Flow['inputs'][number] | undefined) => void;
}) {
  const valid = PARAM_NAME.test(param.name);
  return (
    <div className={styles.paramLine} role="group" aria-label={label}>
      <span className={styles.paramRow}>
        <Input
          aria-label={`${label} name`}
          aria-invalid={!valid || undefined}
          value={param.name}
          maxLength={40}
          onChange={(event) => {
            onChange({ ...param, name: event.target.value });
          }}
        />
        <Select
          className={styles.paramType}
          aria-label={`${label} type`}
          options={PARAM_TYPES.map((type) => ({
            value: type,
            label: typeLabel(paramType(type)),
          }))}
          value={param.type}
          onChange={(event) => {
            const type = PARAM_TYPES.find((t) => t === event.target.value) ?? 'text';
            onChange({ ...param, type });
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          icon={icons.Delete}
          onClick={() => {
            onChange(undefined);
          }}
        >
          {kind === 'input' ? 'Remove input' : 'Remove output'}
        </Button>
      </span>
      {valid ? null : (
        <p className={styles.fieldError}>Start with a letter; letters and digits only.</p>
      )}
    </div>
  );
}
