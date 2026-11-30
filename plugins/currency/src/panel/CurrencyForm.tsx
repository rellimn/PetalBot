/**
 * A currency's fields, shared by its editor and the New currency dialog: name and labels, chat
 * options and earning while watching. Number boxes keep what was typed; `currencyProblems` says
 * what to fix, by field, and `currencyInput` turns a fixed draft into what the server takes.
 */
import { useId } from 'react';
import { Checkbox, Field, Input, NumberInput, SurfaceSection } from '@petalbot/ui-sdk';
import type { CurrencyInput, Earning } from '../model.ts';
import styles from '../panel.module.css';

type EarningDraft = Omit<Earning, 'amount' | 'minutes' | 'chatterBonus' | 'subscriberBonus'> & {
  /** As typed: undefined for an empty box, NaN for text that isn't a number. */
  readonly amount: number | undefined;
  readonly minutes: number | undefined;
  readonly chatterBonus: number | undefined;
  readonly subscriberBonus: number | undefined;
};

/** What the form edits: the input with the earning numbers as typed. */
export type CurrencyDraft = Omit<CurrencyInput, 'earning'> & { readonly earning: EarningDraft };

export type CurrencyField =
  'name' | 'singular' | 'plural' | 'amount' | 'minutes' | 'chatterBonus' | 'subscriberBonus';

const MAX_EARNING = 1_000_000;

/** A number box's problem; `range` words a value outside min..max. */
function numberProblem(
  value: number | undefined,
  min: number,
  max: number,
  range: string,
): string | undefined {
  if (value === undefined || Number.isNaN(value)) return 'Enter a number';
  if (!Number.isInteger(value)) return 'Use a whole number';
  return value < min || value > max ? range : undefined;
}

/** What to fix, by field (earning numbers only while earning is on). */
export function currencyProblems(draft: CurrencyDraft): Partial<Record<CurrencyField, string>> {
  const problems: Partial<Record<CurrencyField, string>> = {};
  if (draft.name.trim() === '') problems.name = 'Enter a name';
  if (draft.singular.trim() === '') problems.singular = 'Enter the word for one';
  if (draft.plural.trim() === '') problems.plural = 'Enter the word for many';
  const { earning } = draft;
  if (earning.enabled) {
    const most = MAX_EARNING.toLocaleString('en');
    const checks: [CurrencyField, number | undefined, number, number, string][] = [
      ['amount', earning.amount, 1, MAX_EARNING, `Use 1 to ${most}`],
      ['minutes', earning.minutes, 1, 60, 'Use 1 to 60'],
      ['chatterBonus', earning.chatterBonus, 0, MAX_EARNING, `Use 0 to ${most}`],
      ['subscriberBonus', earning.subscriberBonus, 0, MAX_EARNING, `Use 0 to ${most}`],
    ];
    for (const [field, value, min, max, range] of checks) {
      const problem = numberProblem(value, min, max, range);
      if (problem !== undefined) problems[field] = problem;
    }
  }
  return problems;
}

/** The first problem, worded for the save footer. */
export function firstProblem(draft: CurrencyDraft): string | undefined {
  return Object.values(currencyProblems(draft))[0];
}

/** Earning numbers that are off keep their stored value when they don't parse. */
const kept = (value: number | undefined, fallback: number): number =>
  value === undefined || !Number.isInteger(value) ? fallback : value;

/** The draft as the server takes it; undefined while something needs fixing. */
export function currencyInput(draft: CurrencyDraft, stored?: Earning): CurrencyInput | undefined {
  if (firstProblem(draft) !== undefined) return undefined;
  const { earning } = draft;
  return {
    ...draft,
    name: draft.name.trim(),
    singular: draft.singular.trim(),
    plural: draft.plural.trim(),
    group: draft.group === null || draft.group.trim() === '' ? null : draft.group.trim(),
    earning: {
      enabled: earning.enabled,
      amount: kept(earning.amount, stored?.amount ?? 10),
      minutes: kept(earning.minutes, stored?.minutes ?? 5),
      chatterBonus: kept(earning.chatterBonus, stored?.chatterBonus ?? 0),
      subscriberBonus: kept(earning.subscriberBonus, stored?.subscriberBonus ?? 0),
    },
  };
}

export function CurrencyForm({
  value,
  onChange,
  disabled,
  showModsAdjust,
  groups,
  nameError,
  showEmpty = true,
  autoFocus = false,
}: {
  readonly value: CurrencyDraft;
  readonly onChange: (next: CurrencyDraft) => void;
  readonly disabled: boolean;
  /** Owners and mods with Edit and delete currencies. */
  readonly showModsAdjust: boolean;
  /** Existing groups, offered while typing. */
  readonly groups: readonly string[];
  /** A problem the server found with the name (taken). */
  readonly nameError?: string | undefined;
  /** Says "Enter a name" for empty texts (a new form shows it only after a try). */
  readonly showEmpty?: boolean;
  /** Focuses Name (a dialog). */
  readonly autoFocus?: boolean;
}) {
  const listId = useId();
  const problems = currencyProblems(value);
  const error = (field: CurrencyField) => {
    if (field === 'name' && nameError !== undefined) return { error: nameError };
    const problem = problems[field];
    if (problem === undefined) return {};
    if (!showEmpty && (field === 'name' || field === 'singular' || field === 'plural')) return {};
    return { error: problem };
  };
  const set = <K extends keyof CurrencyDraft>(key: K, next: CurrencyDraft[K]) => {
    onChange({ ...value, [key]: next });
  };
  const { earning } = value;
  const setEarning = <K extends keyof EarningDraft>(key: K, next: EarningDraft[K]) => {
    onChange({ ...value, earning: { ...earning, [key]: next } });
  };
  const plural = value.plural.trim() === '' ? undefined : value.plural.trim();
  return (
    <>
      <SurfaceSection title="Name and Labels">
        <div className={styles.grid}>
          <Field label="Name" {...error('name')}>
            <Input
              value={value.name}
              maxLength={40}
              disabled={disabled}
              autoFocus={autoFocus}
              onChange={(event) => {
                set('name', event.target.value);
              }}
            />
          </Field>
          <Field label="One" {...error('singular')}>
            <Input
              // A no-break space: the box doesn't keep a trailing plain space.
              prefix={'1\u00a0'}
              placeholder="petal"
              value={value.singular}
              maxLength={30}
              disabled={disabled}
              onChange={(event) => {
                set('singular', event.target.value);
              }}
            />
          </Field>
          <Field label="Many" {...error('plural')}>
            <Input
              prefix={'5\u00a0'}
              placeholder="petals"
              value={value.plural}
              maxLength={30}
              disabled={disabled}
              onChange={(event) => {
                set('plural', event.target.value);
              }}
            />
          </Field>
          <Field label="Group">
            <Input
              placeholder="No group"
              value={value.group ?? ''}
              maxLength={30}
              list={listId}
              disabled={disabled}
              onChange={(event) => {
                set('group', event.target.value === '' ? null : event.target.value);
              }}
            />
          </Field>
          <datalist id={listId}>
            {groups.map((group) => (
              <option key={group} value={group} />
            ))}
          </datalist>
        </div>
      </SurfaceSection>
      <SurfaceSection title="Chat">
        <div className={styles.form}>
          <Checkbox
            label="Viewers can gift it with !give"
            checked={value.gifts}
            disabled={disabled}
            onCheckedChange={(gifts) => {
              set('gifts', gifts);
            }}
          />
          {showModsAdjust ? (
            <Checkbox
              label="Mods may adjust balances"
              checked={value.modsAdjust}
              disabled={disabled}
              onCheckedChange={(modsAdjust) => {
                set('modsAdjust', modsAdjust);
              }}
            />
          ) : null}
        </div>
      </SurfaceSection>
      <SurfaceSection
        title="Earn While Watching"
        info="Only while live. Twitch: everyone connected to chat. Platforms without a viewer list: active chatters only."
      >
        <div className={styles.form}>
          <Checkbox
            label="Earn while watching"
            checked={earning.enabled}
            disabled={disabled}
            onCheckedChange={(enabled) => {
              setEarning('enabled', enabled);
            }}
          />
          {earning.enabled ? (
            <div className={styles.grid}>
              <Field label="Every viewer gets" {...error('amount')}>
                <NumberInput
                  value={earning.amount}
                  {...(plural === undefined ? {} : { unit: plural })}
                  disabled={disabled}
                  onChange={(next) => {
                    setEarning('amount', next);
                  }}
                />
              </Field>
              <Field label="Every" {...error('minutes')}>
                <NumberInput
                  value={earning.minutes}
                  unit="min"
                  disabled={disabled}
                  onChange={(next) => {
                    setEarning('minutes', next);
                  }}
                />
              </Field>
              <Field
                label="Extra for active chatters"
                info="Chatted within those minutes."
                {...error('chatterBonus')}
              >
                <NumberInput
                  value={earning.chatterBonus}
                  {...(plural === undefined ? {} : { unit: plural })}
                  disabled={disabled}
                  onChange={(next) => {
                    setEarning('chatterBonus', next);
                  }}
                />
              </Field>
              <Field
                label="Extra for subscribers"
                info="Adds to the chatter extra."
                {...error('subscriberBonus')}
              >
                <NumberInput
                  value={earning.subscriberBonus}
                  {...(plural === undefined ? {} : { unit: plural })}
                  disabled={disabled}
                  onChange={(next) => {
                    setEarning('subscriberBonus', next);
                  }}
                />
              </Field>
            </div>
          ) : null}
        </div>
      </SurfaceSection>
    </>
  );
}
