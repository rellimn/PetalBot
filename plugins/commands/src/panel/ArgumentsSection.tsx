import { Plus, X } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import {
  Button,
  Checkbox,
  IconButton,
  Input,
  Select,
  SurfaceSection,
  TagInput,
} from '@petalbot/ui-sdk';
import { MAX_ARGS, argProblems, type ArgField } from '../argcheck.ts';
import { usageLine } from '../args.ts';
import type { ArgSpec } from '../model.ts';
import styles from '../panel.module.css';
import { omit } from './labels.ts';
import { NumberInput } from './NumberInput.tsx';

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
      <div className={styles.argPair}>
        <span aria-hidden className={styles.argOptionLabel}>
          Words
        </span>
        <Cell className={styles.argWords} problem={problemOf('values')}>
          {(described) => (
            <TagInput
              aria-label={`${label} words`}
              {...described}
              words
              placeholder="Add a word"
              disabled={disabled}
              values={arg.values ?? []}
              onChange={(values) => {
                const lower = values.map((word) => word.toLowerCase());
                onChange(lower.length === 0 ? omit(arg, 'values') : { ...arg, values: lower });
              }}
            />
          )}
        </Cell>
      </div>
    );
  }
  if (arg.type === 'number') {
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
        {/* Min and max wrap together, never one without the other. */}
        <div className={styles.argBounds}>
          {(['min', 'max'] as const).map((key) => (
            <div key={key} className={styles.argPair}>
              <span aria-hidden className={styles.argOptionLabel}>
                {key === 'min' ? 'Min' : 'Max'}
              </span>
              <Cell className={styles.argBound} problem={problemOf(key)}>
                {(described) => (
                  <NumberInput
                    aria-label={`${label} ${key}`}
                    {...described}
                    disabled={disabled}
                    value={arg[key]}
                    onChange={(value) => {
                      onChange(value === undefined ? omit(arg, key) : { ...arg, [key]: value });
                    }}
                  />
                )}
              </Cell>
            </div>
          ))}
        </div>
      </>
    );
  }
  return null;
}

/** One control of an argument with its problem underneath, tied to it for screen readers. */
function Cell({
  className,
  problem,
  problemId,
  narrowLabel,
  children,
}: {
  readonly className: string | undefined;
  /** Shown above the control only while the column headings are hidden (narrow widths). */
  readonly narrowLabel?: string;
  readonly problem: string | undefined;
  /** The problem is shown under the whole row (narrow columns): only point to it by this id. */
  readonly problemId?: string;
  readonly children: (described: {
    'aria-invalid'?: true;
    'aria-describedby'?: string;
  }) => ReactNode;
}) {
  const ownId = useId();
  const id = problemId ?? ownId;
  return (
    <div className={className}>
      {narrowLabel === undefined ? null : (
        <span aria-hidden className={styles.argNarrowLabel}>
          {narrowLabel}
        </span>
      )}
      {children(problem === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': id })}
      {problem === undefined || problemId !== undefined ? null : (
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
  const base = useId();
  const rowId = (index: number, field: ArgField) => `${base}-${String(index)}-${field}`;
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
                      <Cell
                        className={styles.argName}
                        problem={problemOf(index, 'name')}
                        narrowLabel="Name"
                      >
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
                      <Cell
                        className={styles.argType}
                        narrowLabel="Type"
                        problem={problemOf(index, 'type')}
                        problemId={rowId(index, 'type')}
                      >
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
                      <Cell
                        className={styles.argRequired}
                        problem={problemOf(index, 'required')}
                        problemId={rowId(index, 'required')}
                      >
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
                      <Cell
                        className={styles.argDefault}
                        problem={problemOf(index, 'default')}
                        {...(arg.required ? {} : { narrowLabel: 'Default' })}
                      >
                        {(described) =>
                          arg.required ? null : (
                            <Input
                              aria-label={`${label} default`}
                              {...described}
                              placeholder="Default"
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
                    {(['type', 'required'] as const).map((field) => {
                      const problem = problemOf(index, field);
                      return problem === undefined ? null : (
                        <p key={field} id={rowId(index, field)} className={styles.argError}>
                          {problem}
                        </p>
                      );
                    })}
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
                // After an optional argument only optional ones fit.
                onChange([
                  ...args,
                  { name: freeName(args), type: 'word', required: args.at(-1)?.required ?? true },
                ]);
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
