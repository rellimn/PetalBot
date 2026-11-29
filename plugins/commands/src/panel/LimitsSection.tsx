import { Field, Input, Select, SurfaceSection, type FieldProps } from '@petalbot/ui-sdk';
import type { Limits } from '../model.ts';
import styles from '../panel.module.css';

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
      {NUMBERS.map((field) => (
        <Field key={field.key} label={field.label} {...resetProp(resetOf?.(field.key))}>
          <Input
            type="number"
            min={0}
            max={field.max}
            step={1}
            disabled={disabled}
            {...(field.cap ? { placeholder: 'No cap' } : { unit: 's' })}
            value={field.cap && limits[field.key] === 0 ? '' : String(limits[field.key])}
            onChange={(event) => {
              const value = Math.round(Number(event.target.value));
              onChange({
                ...limits,
                [field.key]: Number.isFinite(value) ? Math.min(Math.max(value, 0), field.max) : 0,
              });
            }}
          />
        </Field>
      ))}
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
