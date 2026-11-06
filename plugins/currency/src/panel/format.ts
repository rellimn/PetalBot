/**
 * Numbers and times as the currency pages show them.
 */
import { describeActor } from '@petalbot/sdk';
import type { Currency, HistoryEntry } from '../model.ts';

export const amountText = (amount: number): string => amount.toLocaleString('en');

/** The singular or plural label for an amount. */
export const unitOf = (currency: Pick<Currency, 'singular' | 'plural'>, amount: number) =>
  amount === 1 ? currency.singular : currency.plural;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", else the date. */
export function ago(at: number, now = Date.now()): string {
  const passed = now - at;
  if (passed < MINUTE) return 'just now';
  if (passed < HOUR) return `${String(Math.floor(passed / MINUTE))} min ago`;
  if (passed < DAY) return `${String(Math.floor(passed / HOUR))} h ago`;
  if (passed < 2 * DAY) return 'yesterday';
  if (passed < 7 * DAY) return `${String(Math.floor(passed / DAY))} days ago`;
  return new Date(at).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
}

const KIND_TEXT: Readonly<Record<HistoryEntry['kind'], string>> = {
  add: 'Added',
  spend: 'Spent',
  set: 'Set',
  'transfer-in': 'Received',
  'transfer-out': 'Given',
  watching: 'Watching',
  import: 'Imported',
  claim: 'Claimed',
};

/** `Added by robin - "raffle win"`; watching and plugins name no one. */
export function historyText(entry: Pick<HistoryEntry, 'kind' | 'actor' | 'reason'>): string {
  // A person taking balance away (panel Remove, `!points remove`) removed it; flows spend.
  const person = entry.actor.kind === 'user' || entry.actor.kind === 'viewer';
  const what = entry.kind === 'spend' && person ? 'Removed' : KIND_TEXT[entry.kind];
  const quiet = entry.kind === 'watching' || entry.actor.kind === 'plugin';
  const who = quiet ? '' : ` by ${describeActor(entry.actor)}`;
  return `${what}${who}${entry.reason === null ? '' : ` - "${entry.reason}"`}`;
}
