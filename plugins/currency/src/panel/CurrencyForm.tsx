/**
 * A currency's fields, shared by the Settings page's card and the New currency dialog: name,
 * labels, group, gifting, mods adjusting and earning while watching.
 */
import { useId } from 'react';
import { Field, Input, Switch } from '@petalbot/ui-sdk';
import type { CurrencyInput } from '../model.ts';
import styles from '../panel.module.css';

/** What the form edits: the input with numbers as typed. */
export type CurrencyDraft = CurrencyInput;

export function CurrencyForm({
  value,
  onChange,
  disabled,
  showModsAdjust,
  groups,
}: {
  readonly value: CurrencyDraft;
  readonly onChange: (next: CurrencyDraft) => void;
  readonly disabled: boolean;
  /** Owners and mods with Edit and delete currencies. */
  readonly showModsAdjust: boolean;
  /** Existing groups, offered while typing. */
  readonly groups: readonly string[];
}) {
  const listId = useId();
  const set = <K extends keyof CurrencyDraft>(key: K, next: CurrencyDraft[K]) => {
    onChange({ ...value, [key]: next });
  };
  const earning = value.earning;
  const setEarning = <K extends keyof CurrencyDraft['earning']>(
    key: K,
    next: CurrencyDraft['earning'][K],
  ) => {
    onChange({ ...value, earning: { ...earning, [key]: next } });
  };
  const number = (text: string) => (text === '' ? 0 : Math.trunc(Number(text)));
  return (
    <div className={styles.form}>
      <div className={styles.grid}>
        <Field label="Name">
          <Input
            value={value.name}
            maxLength={40}
            disabled={disabled}
            onChange={(event) => {
              set('name', event.target.value);
            }}
          />
        </Field>
        <Field label="One" help={`"1 ${value.singular}"`}>
          <Input
            value={value.singular}
            maxLength={30}
            disabled={disabled}
            onChange={(event) => {
              set('singular', event.target.value);
            }}
          />
        </Field>
        <Field label="Many" help={`"5 ${value.plural}"`}>
          <Input
            value={value.plural}
            maxLength={30}
            disabled={disabled}
            onChange={(event) => {
              set('plural', event.target.value);
            }}
          />
        </Field>
        <Field label="Group" help="Pick or type a new one">
          <Input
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
      <label className={styles.inline}>
        <Switch
          label="Viewers can gift it with !give"
          checked={value.gifts}
          disabled={disabled}
          onCheckedChange={(gifts) => {
            set('gifts', gifts);
          }}
        />
        <span>Viewers can gift it with !give</span>
      </label>
      {showModsAdjust ? (
        <label className={styles.inline}>
          <Switch
            label="Mods may adjust balances"
            checked={value.modsAdjust}
            disabled={disabled}
            onCheckedChange={(modsAdjust) => {
              set('modsAdjust', modsAdjust);
            }}
          />
          <span>Mods may adjust balances</span>
        </label>
      ) : null}
      <label className={styles.inline}>
        <Switch
          label="Earn while watching"
          checked={earning.enabled}
          disabled={disabled}
          onCheckedChange={(enabled) => {
            setEarning('enabled', enabled);
          }}
        />
        <span>Earn while watching</span>
      </label>
      {earning.enabled ? (
        <p className={styles.muted}>
          Only while live. Twitch: everyone connected to chat. Platforms without a viewer list:
          active chatters only.
        </p>
      ) : null}
      {earning.enabled ? (
        <div className={styles.grid}>
          <Field label="Every viewer gets">
            <Input
              type="number"
              min={1}
              value={earning.amount}
              disabled={disabled}
              onChange={(event) => {
                setEarning('amount', number(event.target.value));
              }}
            />
          </Field>
          <Field label="Every (minutes)">
            <Input
              type="number"
              min={1}
              max={60}
              value={earning.minutes}
              disabled={disabled}
              onChange={(event) => {
                setEarning('minutes', number(event.target.value));
              }}
            />
          </Field>
          <Field label="Extra for active chatters" help="Chatted within those minutes">
            <Input
              type="number"
              min={0}
              value={earning.chatterBonus}
              disabled={disabled}
              onChange={(event) => {
                setEarning('chatterBonus', number(event.target.value));
              }}
            />
          </Field>
          <Field label="Extra for subscribers" help="Adds to the chatter extra">
            <Input
              type="number"
              min={0}
              value={earning.subscriberBonus}
              disabled={disabled}
              onChange={(event) => {
                setEarning('subscriberBonus', number(event.target.value));
              }}
            />
          </Field>
        </div>
      ) : null}
    </div>
  );
}
