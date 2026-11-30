import { Plus, X } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Button, Checkbox, IconButton, Input, Select, SurfaceSection } from '@petalbot/ui-sdk';
import { MAX_ARGS, argProblems, type ArgField } from '../argcheck.ts';
import { usageLine } from '../args.ts';
import type { ArgSpec } from '../model.ts';
import styles from '../panel.module.css';
import { omit } from './labels.ts';

const BUILTIN_OPTIONS = [
  { value: 'word', label: 'Word' },
  { value: 'number', label: 'Number' },
  { value: 'choice', label: 'Choice' },
  { value: 'viewer', label: 'Viewer' },
  { value: 'time', label: 'Time' },
  { value: 'duration', label: 'Duration' },
  { value: 'rest', label: 'Rest of the message' },
];

export interface ArgumentType {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
}

/** A free name `arg<N>`. */
function freeName(args: readonly ArgSpec[]): string {
  for (let n = 1; ; n += 1) {
    const name = `arg${String(n)}`;
    if (!args.some((arg) => arg.name === name)) return name;
  }
}

const numberOrUndefined = (text: string): number | undefined =>
  text.trim() === '' || !Number.isFinite(Number(text)) ? undefined : Number(text);

function ArgumentOptions({
  arg,
  label,
  disabled,
  problemOf,
  onChange,
}: {
  readonly arg: ArgSpec;
  readonly label: string;
  readonly disabled: boolean;
  readonly problemOf: (field: ArgField) => string | undefined;
  readonly onChange: (arg: ArgSpec) => void;
}) {
  if (arg.type === 'choice') {
    return (
      <Cell className={styles.argWords} problem={problemOf('values')}>
        {(described) => (
          <Input
            aria-label={`${label} words`}
            {...described}
            prefix="Words"
            placeholder="on, off"
            disabled={disabled}
            value={(arg.values ?? []).join(', ')}
            onChange={(event) => {
              const values = event.target.value
                .split(/[\s,]+/)
                .map((word) => word.toLowerCase())
                .filter((word) => word !== '');
              onChange(values.length === 0 ? omit(arg, 'values') : { ...arg, values });
            }}
          />
        )}
      </Cell>
    );
  }
  if (arg.type === 'number') {
    const bound = (key: 'min' | 'max', text: string) => {
      const value = numberOrUndefined(text);
      onChange(value === undefined ? omit(arg, key) : { ...arg, [key]: value });
    };
    return (
      <>
        <Checkbox
          label="Whole numbers only"
          checked={arg.integer === true}
          disabled={disabled}
          onCheckedChange={(integer) => {
            onChange({ ...arg, integer });
          }}
        />
        {(['min', 'max'] as const).map((key) => (
          <Cell key={key} className={styles.argBound} problem={problemOf(key)}>
            {(described) => (
              <Input
                aria-label={`${label} ${key}`}
                {...described}
                prefix={key === 'min' ? 'Min' : 'Max'}
                type="number"
                disabled={disabled}
                value={arg[key] === undefined ? '' : String(arg[key])}
                onChange={(event) => {
                  bound(key, event.target.value);
                }}
              />
            )}
          </Cell>
        ))}
      </>
    );
  }
  return null;
}

/** One control of an argument with its problem underneath, tied to it for screen readers. */
function Cell({
  className,
  problem,
  children,
}: {
  readonly className: string | undefined;
  readonly problem: string | undefined;
  readonly children: (described: {
    'aria-invalid'?: true;
    'aria-describedby'?: string;
  }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={className}>
      {children(problem === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': id })}
      {problem === undefined ? null : (
        <p id={id} className={styles.argError}>
          {problem}
        </p>
      )}
    </div>
  );
}

/** The arguments of an own command, with its usage line and usage reply field. */
export function ArgumentsSection({
  name,
  args,
  onChange,
  types,
  disabled,
  children,
}: {
  readonly name: string;
  readonly args: readonly ArgSpec[];
  readonly onChange: (args: ArgSpec[]) => void;
  /** Argument types other plugins ship. */
  readonly types: readonly ArgumentType[];
  readonly disabled: boolean;
  /** The usage reply field. */
  readonly children: ReactNode;
}) {
  const options = [
    ...BUILTIN_OPTIONS,
    ...types.map((type) => ({ value: type.id, label: type.label, group: 'From plugins' })),
  ];
  const change = (index: number, arg: ArgSpec) => {
    onChange(args.map((current, i) => (i === index ? arg : current)));
  };
  const placeholder = (type: string) => types.find((t) => t.id === type)?.placeholder;
  const problems = argProblems(args);
  const problemOf = (index: number, field: ArgField) =>
    problems.find((problem) => problem.index === index && problem.field === field)?.message;
  return (
    <SurfaceSection
      title="Arguments"
      info={'Optional arguments come last; the last one can be "Rest of the message".'}
    >
      <div className={styles.form}>
        {args.length === 0 ? (
          <p className={styles.muted}>No arguments: anything after the name is ignored.</p>
        ) : (
          <div className={styles.args}>
            <div className={styles.argHead} aria-hidden>
              <span>Name</span>
              <span>Type</span>
              <span>Required</span>
              <span>Default</span>
            </div>
            <ol className={styles.argList}>
              {args.map((arg, index) => {
                const label = `Argument ${String(index + 1)}`;
                const hasOptions = arg.type === 'number' || arg.type === 'choice';
                return (
                  <li key={index} className={styles.argItem}>
                    <div role="group" aria-label={label} className={styles.argRow}>
                      <Cell className={styles.argName} problem={problemOf(index, 'name')}>
                        {(described) => (
                          <Input
                            aria-label={`${label} name`}
                            {...described}
                            disabled={disabled}
                            value={arg.name}
                            onChange={(event) => {
                              change(index, { ...arg, name: event.target.value.trim() });
                            }}
                          />
                        )}
                      </Cell>
                      <Cell className={styles.argType} problem={problemOf(index, 'type')}>
                        {(described) => (
                          <Select
                            aria-label={`${label} type`}
                            {...described}
                            disabled={disabled}
                            value={arg.type}
                            options={options}
                            onChange={(event) => {
                              const type = event.target.value;
                              change(index, {
                                name: arg.name,
                                type,
                                required: arg.required,
                                ...(arg.default === undefined ? {} : { default: arg.default }),
                                ...(type === 'choice'
                                  ? { values: arg.values ?? ['on', 'off'] }
                                  : {}),
                              });
                            }}
                          />
                        )}
                      </Cell>
                      <Cell className={styles.argRequired} problem={problemOf(index, 'required')}>
                        {(described) => (
                          <span className={styles.argCheck}>
                            <Checkbox
                              label={<span className={styles.srOnly}>{`${label} required`}</span>}
                              {...described}
                              checked={arg.required}
                              disabled={disabled}
                              onCheckedChange={(required) => {
                                change(
                                  index,
                                  required
                                    ? { ...omit(arg, 'default'), required }
                                    : { ...arg, required },
                                );
                              }}
                            />
                            <span aria-hidden className={styles.argRequiredText}>
                              Required
                            </span>
                          </span>
                        )}
                      </Cell>
                      <Cell className={styles.argDefault} problem={problemOf(index, 'default')}>
                        {(described) =>
                          arg.required ? null : (
                            <Input
                              aria-label={`${label} default`}
                              {...described}
                              disabled={disabled}
                              value={arg.default ?? ''}
                              onChange={(event) => {
                                change(
                                  index,
                                  event.target.value === ''
                                    ? omit(arg, 'default')
                                    : { ...arg, default: event.target.value },
                                );
                              }}
                            />
                          )
                        }
                      </Cell>
                      <div className={styles.argRemove}>
                        {disabled ? null : (
                          <IconButton
                            size="sm"
                            variant="ghost"
                            icon={X}
                            label={`Remove argument ${String(index + 1)}`}
                            onClick={() => {
                              onChange(args.filter((_, i) => i !== index));
                            }}
                          />
                        )}
                      </div>
                    </div>
                    {hasOptions ? (
                      <div
                        role="group"
                        aria-label={`${label} options`}
                        className={styles.argOptions}
                      >
                        <ArgumentOptions
                          arg={arg}
                          label={label}
                          disabled={disabled}
                          problemOf={(field) => problemOf(index, field)}
                          onChange={(next) => {
                            change(index, next);
                          }}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
        {disabled ? null : (
          <div className={styles.inline}>
            <Button
              size="sm"
              icon={Plus}
              disabled={args.length >= MAX_ARGS}
              onClick={() => {
                onChange([...args, { name: freeName(args), type: 'word', required: true }]);
              }}
            >
              Add argument
            </Button>
          </div>
        )}
        <p className={styles.usage}>Usage: {usageLine(name, null, args, placeholder)}</p>
        {children}
      </div>
    </SurfaceSection>
  );
}
