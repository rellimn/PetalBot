/**
 * What holds for all currencies, one save scope: the default currency, how long history is kept
 * and the logins that never earn while watching.
 */
import { useState } from 'react';
import { Field, Input, Select, Surface, SurfaceSection, Textarea } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { Currency, CurrencySettings } from '../model.ts';
import styles from '../panel.module.css';

export function AllCurrencies({
  settings,
  currencies,
  canEdit,
}: {
  readonly settings: CurrencySettings;
  readonly currencies: readonly Currency[];
  readonly canEdit: boolean;
}) {
  const usable = currencies.filter((currency) => !currency.archived);
  const initial = {
    defaultCurrency: settings.defaultCurrency ?? usable[0]?.id ?? '',
    days: String(settings.retentionDays),
    ignore: settings.ignoreNames.join('\n'),
  };
  const [defaultCurrency, setDefault] = useState(initial.defaultCurrency);
  const [days, setDays] = useState(initial.days);
  const [ignore, setIgnore] = useState(initial.ignore);
  const dirty =
    defaultCurrency !== initial.defaultCurrency ||
    days !== initial.days ||
    ignore !== initial.ignore;
  const update = api.currency.updateSettings.useMutation();
  const retentionDays = Math.trunc(Number(days));
  const validDays = days !== '' && retentionDays >= 7 && retentionDays <= 3650;
  const ignoreNames = ignore
    .split(/[\n,]+/)
    .map((name) => name.trim().replace(/^@/, '').toLowerCase())
    .filter((name) => name !== '');
  const save = async (): Promise<boolean> => {
    if (!validDays) return false;
    try {
      const result = await update.mutateAsync({
        ...(defaultCurrency === '' ? {} : { defaultCurrency }),
        retentionDays,
        ignoreNames: [...new Set(ignoreNames)],
      });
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
              ...(validDays ? {} : { blocked: 'Use 7 to 3650 days' }),
              saveLabel: 'Save settings',
              onSave: save,
              onDiscard: () => {
                setDefault(initial.defaultCurrency);
                setDays(initial.days);
                setIgnore(initial.ignore);
              },
            },
          }
        : {})}
    >
      <SurfaceSection>
        <div className={styles.grid}>
          <Field label="Default currency" help="Chat commands without a currency use it">
            <Select
              value={defaultCurrency}
              disabled={!canEdit || usable.length === 0}
              onChange={(event) => {
                setDefault(event.target.value);
              }}
              options={usable.map((currency) => ({ value: currency.id, label: currency.name }))}
            />
          </Field>
          <Field
            label="Keep history (days)"
            help="Changes people made and imports are always kept"
            error={validDays ? undefined : '7 to 3650 days'}
          >
            <Input
              type="number"
              min={7}
              max={3650}
              value={days}
              disabled={!canEdit}
              onChange={(event) => {
                setDays(event.target.value);
              }}
            />
          </Field>
        </div>
        <Field label="Never earn while watching" help="One login per line (other bots)">
          <Textarea
            rows={4}
            value={ignore}
            disabled={!canEdit}
            onChange={(event) => {
              setIgnore(event.target.value);
            }}
          />
        </Field>
      </SurfaceSection>
    </Surface>
  );
}
