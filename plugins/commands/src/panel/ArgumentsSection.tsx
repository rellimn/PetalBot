import { Plus, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, Checkbox, IconButton, Input, Select, SurfaceSection } from '@petalbot/ui-sdk';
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
  onChange,
}: {
  readonly arg: ArgSpec;
  readonly label: string;
  readonly disabled: boolean;
  readonly onChange: (arg: ArgSpec) => void;
}) {
  if (arg.type === 'choice') {
    return (
      <Input
        aria-label={`${label} words`}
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
    );
  }
  if (arg.type === 'number') {
    const bound = (key: 'min' | 'max', text: string) => {
      const value = numberOrUndefined(text);
      onChange(value === undefined ? omit(arg, key) : { ...arg, [key]: value });
    };
    return (
      <span className={styles.inline}>
        <Checkbox
          label={<span className={styles.small}>Whole numbers only</span>}
          checked={arg.integer === true}
          disabled={disabled}
          onCheckedChange={(integer) => {
            onChange({ ...arg, integer });
          }}
        />
        <Input
          aria-label={`${label} min`}
          placeholder="min"
          type="number"
          className={styles.narrow}
          disabled={disabled}
          value={arg.min === undefined ? '' : String(arg.min)}
          onChange={(event) => {
            bound('min', event.target.value);
          }}
        />
        <Input
          aria-label={`${label} max`}
          placeholder="max"
          type="number"
          className={styles.narrow}
          disabled={disabled}
          value={arg.max === undefined ? '' : String(arg.max)}
          onChange={(event) => {
            bound('max', event.target.value);
          }}
        />
      </span>
    );
  }
  return null;
}

/** The arguments table of an own command, with its usage line and usage reply field. */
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
  return (
    <SurfaceSection
      title="Arguments"
      info={'Optional arguments come last; the last one can be "Rest of the message".'}
    >
      <div className={styles.form}>
        {args.length === 0 ? (
          <p className={styles.muted}>No arguments: anything after the name is ignored.</p>
        ) : (
          <div className={styles.scroller}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Required</th>
                  <th>Default</th>
                  <th>Options</th>
                  <th>
                    <span className={styles.srOnly}>Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {args.map((arg, index) => {
                  const label = `Argument ${String(index + 1)}`;
                  return (
                    <tr key={index}>
                      <td>
                        <Input
                          aria-label={`${label} name`}
                          disabled={disabled}
                          value={arg.name}
                          onChange={(event) => {
                            change(index, { ...arg, name: event.target.value.trim() });
                          }}
                        />
                      </td>
                      <td>
                        <Select
                          aria-label={`${label} type`}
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
                              ...(type === 'choice' ? { values: arg.values ?? ['on', 'off'] } : {}),
                            });
                          }}
                        />
                      </td>
                      <td>
                        <Checkbox
                          label={<span className={styles.srOnly}>{`${label} required`}</span>}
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
                      </td>
                      <td>
                        {arg.required ? null : (
                          <Input
                            aria-label={`${label} default`}
                            className={styles.narrow}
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
                        )}
                      </td>
                      <td>
                        <ArgumentOptions
                          arg={arg}
                          label={label}
                          disabled={disabled}
                          onChange={(next) => {
                            change(index, next);
                          }}
                        />
                      </td>
                      <td>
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
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {disabled ? null : (
          <div className={styles.inline}>
            <Button
              size="sm"
              icon={Plus}
              disabled={args.length >= 10}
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
