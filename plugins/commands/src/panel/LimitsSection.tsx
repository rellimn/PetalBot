import { Field, Select, SurfaceSection, type FieldProps } from '@petalbot/ui-sdk';
import type { Limits } from '../model.ts';
import styles from '../panel.module.css';
import { NumberInput } from './NumberInput.tsx';

type NumberKey = keyof Omit<Limits, 'countAcross'>;

const NUMBERS: readonly {
  readonly key: NumberKey;
  readonly label: string;
  readonly max: number;
  /** Caps: 0 means none, shown as an empty box with "No cap". */
  readonly cap: boolean;
}[] = [
  { key: 'cooldownSeconds', label: 'Cooldown', max: 86_400, cap: false },
  { key: 'viewerCooldownSeconds', label: 'Cooldown per viewer', max: 86_400, cap: false },
  { key: 'perShow', label: 'Uses per stream', max: 10_000, cap: true },
  { key: 'perViewerPerShow', label: 'Uses per viewer, per stream', max: 10_000, cap: true },
];

/** What's wrong with a typed limit, worded as a fix (the box keeps what was typed). */
export function limitProblem(value: number, max: number): string | undefined {
  if (Number.isNaN(value)) return 'Enter a number';
  if (!Number.isInteger(value)) return 'Enter a whole number';
  if (value < 0) return 'Enter 0 or more';
  return value > max ? `Enter at most ${String(max)}` : undefined;
}

/** Whether any limit needs fixing before Save. */
export const limitsBroken = (limits: Limits): boolean =>
  NUMBERS.some((field) => limitProblem(limits[field.key], field.max) !== undefined);

/** What a viewer meets when a limit stops a use: the Limits section's toggletip. */
export const LIMITS_INFO = 'Blocked uses stay silent. You and your mods skip cooldowns and caps.';

const resetProp = (reset: FieldProps['reset']) => (reset === undefined ? {} : { reset });

/** The four limits and "Count limits". */
export function LimitsFields({
  limits,
  onChange,
  disabled,
  resetOf,
}: {
  readonly limits: Limits;
  readonly onChange: (limits: Limits) => void;
  readonly disabled: boolean;
  /** Per limit: whether it differs from a declared default, and how to reset it. */
  readonly resetOf?: (key: keyof Limits) => FieldProps['reset'];
}) {
  return (
    <div className={styles.grid}>
      {NUMBERS.map((field) => {
        const problem = limitProblem(limits[field.key], field.max);
        return (
          <Field
            key={field.key}
            label={field.label}
            {...(problem === undefined ? {} : { error: problem })}
            {...resetProp(resetOf?.(field.key))}
          >
            <NumberInput
              disabled={disabled}
              empty={0}
              {...(field.cap ? { placeholder: 'No cap', blankWhen: 0 } : { unit: 's' })}
              value={limits[field.key]}
              onChange={(value) => {
                onChange({ ...limits, [field.key]: value ?? 0 });
              }}
            />
          </Field>
        );
      })}
      <Field label="Count limits" {...resetProp(resetOf?.('countAcross'))}>
        <Select
          disabled={disabled}
          value={limits.countAcross}
          options={[
            { value: 'all', label: 'All chats together' },
            { value: 'each', label: 'Each chat separately' },
          ]}
          onChange={(event) => {
            onChange({ ...limits, countAcross: event.target.value === 'each' ? 'each' : 'all' });
          }}
        />
      </Field>
    </div>
  );
}

/** "Limits" as a section of a command's surface. */
export function LimitsSection(props: Parameters<typeof LimitsFields>[0]) {
  return (
    <SurfaceSection title="Limits" info={LIMITS_INFO}>
      <LimitsFields {...props} />
    </SurfaceSection>
  );
}
