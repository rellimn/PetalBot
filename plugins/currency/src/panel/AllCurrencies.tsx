/**
 * What holds for all currencies, one save scope: how long history is kept and the logins that
 * never earn while watching. The default currency is set from each currency's "..." menu.
 */
import { useState } from 'react';
import { Field, NumberInput, Surface, SurfaceSection, TagInput, sameValue } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { CurrencySettings } from '../model.ts';
import styles from '../panel.module.css';

/** Logins as stored: lowercase, without "@", each once. */
const logins = (values: readonly string[]): string[] => [
  ...new Set(
    values.map((value) => value.trim().replace(/^@/, '').toLowerCase()).filter((v) => v !== ''),
  ),
];

function daysProblem(days: number | undefined): string | undefined {
  if (days === undefined || Number.isNaN(days)) return 'Enter a number';
  return Number.isInteger(days) && days >= 7 && days <= 3650 ? undefined : 'Use 7 to 3650 days';
}

export function AllCurrencies({
  settings,
  canEdit,
}: {
  readonly settings: CurrencySettings;
  readonly canEdit: boolean;
}) {
  const [days, setDays] = useState<number | undefined>(settings.retentionDays);
  const [ignore, setIgnore] = useState<readonly string[]>(settings.ignoreNames);
  const update = api.currency.updateSettings.useMutation({ error: 'Saving the settings failed' });
  const dirty =
    !sameValue(days, settings.retentionDays) || !sameValue(ignore, settings.ignoreNames);
  const problem = daysProblem(days);
  const save = async (): Promise<boolean> => {
    if (problem !== undefined || days === undefined) return false;
    try {
      const result = await update.mutateAsync({ retentionDays: days, ignoreNames: [...ignore] });
      return result.ok;
    } catch {
      return false;
    }
  };
  return (
    <Surface
      title="All currencies"
      {...(canEdit
        ? {
            save: {
              dirty,
              saving: update.isPending,
              ...(problem === undefined ? {} : { blocked: problem }),
              onSave: save,
              onDiscard: () => {
                setDays(settings.retentionDays);
                setIgnore(settings.ignoreNames);
              },
            },
          }
        : {})}
    >
      <SurfaceSection>
        <div className={styles.form}>
          <div className={styles.narrow}>
            <Field
              label="Keep history"
              info="Changes people made and imports are always kept."
              {...(problem === undefined ? {} : { error: problem })}
            >
              <NumberInput value={days} unit="days" disabled={!canEdit} onChange={setDays} />
            </Field>
          </div>
          <Field
            label="Never earn while watching"
            info="Other bots in chat. Each connection's own bot never earns."
          >
            <TagInput
              words
              prefix="@"
              placeholder="Add a login"
              values={ignore}
              disabled={!canEdit}
              onChange={(next) => {
                setIgnore(logins(next));
              }}
            />
          </Field>
        </div>
      </SurfaceSection>
    </Surface>
  );
}
