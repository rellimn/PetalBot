import { Card, Field, Input, Select } from '@petalbot/ui-sdk';
import type { Limits } from '../model.ts';
import styles from '../panel.module.css';

const NUMBERS: readonly {
  key: keyof Omit<Limits, 'countAcross'>;
  label: string;
  help: string;
  max: number;
}[] = [
  { key: 'cooldownSeconds', label: 'Cooldown', help: 'Seconds after anyone used it', max: 86_400 },
  {
    key: 'viewerCooldownSeconds',
    label: 'Cooldown per viewer',
    help: 'Seconds after the same viewer used it',
    max: 86_400,
  },
  { key: 'perShow', label: 'Uses per stream', help: '0 = no cap', max: 10_000 },
  {
    key: 'perViewerPerShow',
    label: 'Uses per viewer, per stream',
    help: '0 = no cap',
    max: 10_000,
  },
];

/** The four limits and "Count limits", as a card or inside another one. */
export function LimitsFields({
  limits,
  onChange,
  disabled,
}: {
  readonly limits: Limits;
  readonly onChange: (limits: Limits) => void;
  readonly disabled: boolean;
}) {
  return (
    <>
      <div className={styles.grid}>
        {NUMBERS.map((field) => (
          <Field key={field.key} label={field.label} help={field.help}>
            <Input
              type="number"
              min={0}
              max={field.max}
              step={1}
              disabled={disabled}
              value={String(limits[field.key])}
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
      </div>
      <Field label="Count limits">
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
      <p className={styles.muted}>
        Blocked uses stay silent. You and your mods skip cooldowns and caps.
      </p>
    </>
  );
}

export function LimitsCard(props: Parameters<typeof LimitsFields>[0]) {
  return (
    <Card title="Limits">
      <div className={styles.form}>
        <LimitsFields {...props} />
      </div>
    </Card>
  );
}
