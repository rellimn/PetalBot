/**
 * The chat commands `!points` (with add/remove/set for mods), `!top` and `!give`, and the
 * argument types Currency and Amount, shipped into the commands plugin's slots. Every text a
 * viewer sees is a reply text or a problem text declared here and editable on the Commands
 * page; the commands plugin renders and sends them.
 */
import type { z } from 'zod';
import type { Actor, Role, Viewer } from '@petalbot/sdk';
import { panelRoleOf } from '@petalbot-plugin/chat/contract';
import type { commandsContract } from '@petalbot-plugin/commands/contract';
import { findCurrency, matchCurrency, type CurrencyDb, type StoredCurrency } from './currencies.ts';
import { add, balanceOf, remove, setBalance, topOf, transfer, type Change } from './ledger.ts';
import { MAX_AMOUNT } from './model.ts';

type Slots = (typeof commandsContract)['providers'];
type CommandInfo = z.input<Slots['pluginCommand']['info']>;
type TypeInfo = z.input<Slots['argumentType']['info']>;
export type RunInput = z.output<Slots['pluginCommand']['methods']['run']['input']>;
export type RunResult = z.input<Slots['pluginCommand']['methods']['run']['output']>;
export type ParseInput = z.output<Slots['argumentType']['methods']['parse']['input']>;
export type ParseResult = z.input<Slots['argumentType']['methods']['parse']['output']>;

const NONE = {
  cooldownSeconds: 0,
  viewerCooldownSeconds: 0,
  perShow: 0,
  perViewerPerShow: 0,
  countAcross: 'all',
} as const;

/** What the Commands page's previews show for the values. */
const SAMPLES: Readonly<Record<string, string | number>> = {
  currency: 'Petals',
  unit: 'petals',
  amount: 120,
  balance: 480,
  viewer: 'Kim',
  word: 'abc',
  min: 1,
  max: MAX_AMOUNT.toLocaleString('en'),
};

const text = (label: string, template: string, values: string[]) => ({
  label,
  template,
  values,
  samples: Object.fromEntries(
    values.flatMap((value) => {
      const sample = SAMPLES[value];
      return sample === undefined ? [] : [[value, sample]];
    }),
  ),
});
/** A reply for something that went wrong: folded on the Commands page. */
const failure = (label: string, template: string, values: string[]) => ({
  ...text(label, template, values),
  advanced: true,
});

const BASE_VALUES = ['currency', 'unit'];
const CURRENCY_ARG = { name: 'currency', type: 'currency:currency', required: false } as const;
const notAllowed = failure('Not allowed', "You can't change {currency} balances.", ['currency']);

export const POINTS_INFO: CommandInfo = {
  label: 'Points',
  name: 'points',
  entries: [
    {
      sub: null,
      args: [
        // A currency or, alone, a viewer: named for the usage line `!points [currency] [@user]`.
        { name: 'currency', type: 'word', required: false },
        { name: 'user', type: 'viewer', required: false },
      ],
      role: 'everyone',
      limits: { ...NONE, viewerCooldownSeconds: 10 },
      replies: {
        own: text('Your balance', 'You have {amount} {unit}.', [...BASE_VALUES, 'amount']),
        other: text("Someone's balance", '{viewer} has {amount} {unit}.', [
          ...BASE_VALUES,
          'amount',
          'viewer',
        ]),
        unknown: failure('Unknown name', "I don't know a viewer or currency called {word}.", [
          'word',
        ]),
      },
    },
    {
      sub: 'add',
      args: [
        { name: 'user', type: 'viewer', required: true },
        { name: 'amount', type: 'number', required: true, integer: true, min: 1, max: MAX_AMOUNT },
        CURRENCY_ARG,
      ],
      role: 'mod',
      limits: NONE,
      replies: {
        added: text('Added', 'Gave {amount} {unit} to {viewer}. They have {balance} now.', [
          ...BASE_VALUES,
          'amount',
          'viewer',
          'balance',
        ]),
        notAllowed,
        tooLarge: failure('Too much', "{viewer} can't hold that many {unit}.", [
          ...BASE_VALUES,
          'viewer',
        ]),
      },
    },
    {
      sub: 'remove',
      args: [
        { name: 'user', type: 'viewer', required: true },
        { name: 'amount', type: 'currency:amount', required: true },
        CURRENCY_ARG,
      ],
      role: 'mod',
      limits: NONE,
      replies: {
        removed: text('Removed', 'Took {amount} {unit} from {viewer}. They have {balance} now.', [
          ...BASE_VALUES,
          'amount',
          'viewer',
          'balance',
        ]),
        nothing: failure('Nothing to take', '{viewer} has no {unit}.', [...BASE_VALUES, 'viewer']),
        notAllowed,
      },
    },
    {
      sub: 'set',
      args: [
        { name: 'user', type: 'viewer', required: true },
        { name: 'amount', type: 'number', required: true, integer: true, min: 0, max: MAX_AMOUNT },
        CURRENCY_ARG,
      ],
      role: 'mod',
      limits: NONE,
      replies: {
        set: text('Set', '{viewer} has {balance} {unit} now.', [
          ...BASE_VALUES,
          'viewer',
          'balance',
        ]),
        notAllowed,
      },
    },
  ],
};

export const TOP_INFO: CommandInfo = {
  label: 'Top list',
  name: 'top',
  entries: [
    {
      sub: null,
      args: [CURRENCY_ARG],
      role: 'everyone',
      limits: { ...NONE, cooldownSeconds: 30 },
      replies: {
        list: text('Top list', 'Top {currency}: {list}', ['currency', 'list']),
        place: {
          ...text('One place', '{rank}. {viewer} ({amount})', ['rank', 'viewer', 'amount', 'unit']),
          item: true,
          into: 'list',
          items: [
            { rank: 1, viewer: 'Robin', amount: 1200, unit: 'petals' },
            { rank: 2, viewer: 'Kim', amount: 900, unit: 'petals' },
            { rank: 3, viewer: 'Sam', amount: 1, unit: 'petal' },
          ],
        },
        empty: text('Nobody yet', 'Nobody has any {unit} yet.', BASE_VALUES),
      },
    },
  ],
};

export const GIVE_INFO: CommandInfo = {
  label: 'Give',
  name: 'give',
  entries: [
    {
      sub: null,
      args: [
        { name: 'user', type: 'viewer', required: true },
        { name: 'amount', type: 'currency:amount', required: true },
        CURRENCY_ARG,
      ],
      role: 'everyone',
      limits: NONE,
      replies: {
        given: text('Given', 'You gave {amount} {unit} to {viewer}.', [
          ...BASE_VALUES,
          'amount',
          'viewer',
        ]),
        notEnough: failure('Not enough', 'You only have {balance} {unit}.', [
          ...BASE_VALUES,
          'balance',
        ]),
        giftsOff: failure('Gifts off', "{currency} can't be given.", BASE_VALUES),
        self: failure('To yourself', "You can't give to yourself.", BASE_VALUES),
        bot: failure('To the bot', "The bot can't take {unit}.", BASE_VALUES),
        tooLarge: failure('Too much', "{viewer} can't hold that many {unit}.", [
          ...BASE_VALUES,
          'viewer',
        ]),
      },
    },
  ],
};

/** Every reply each entry's `run` may name (checked against the infos by a test). */
export const REPLIES_USED: Record<string, Record<string, string[]>> = {
  'currency:points': {
    '': ['own', 'other', 'unknown'],
    add: ['added', 'notAllowed', 'tooLarge'],
    remove: ['removed', 'nothing', 'notAllowed'],
    set: ['set', 'notAllowed'],
  },
  'currency:top': { '': ['list', 'place', 'empty'] },
  'currency:give': { '': ['given', 'notEnough', 'giftsOff', 'self', 'bot', 'tooLarge'] },
};

export const CURRENCY_TYPE: TypeInfo = {
  label: 'Currency',
  placeholder: '<currency>',
  valueType: { kind: 'text' },
  problems: {
    unknown: text('Not found', 'There\'s no currency "{word}".', ['word']),
    archived: text('Archived', '{currency} is archived.', ['word', 'currency']),
  },
};

export const AMOUNT_TYPE: TypeInfo = {
  label: 'Amount',
  placeholder: '<amount>',
  valueType: { kind: 'number', integer: true },
  problems: {
    // The built-in number type's texts, so `!points add` and `!points remove` answer a typo alike.
    notAnAmount: text('Not a number', '"{word}" isn\'t a number.', ['word']),
    notWhole: text('Not a whole number', '"{word}" isn\'t a whole number.', ['word']),
    tooSmall: text('Too small', '"{word}" is less than {min}.', ['word', 'min']),
    tooLarge: text('Too large', '"{word}" is more than {max}.', ['word', 'max']),
  },
};

export interface ChatDeps {
  readonly db: CurrencyDb;
  defaultCurrency(): Promise<string | null>;
  /** A viewer by name on the connection's platform (`@` optional), or null. */
  findViewer(connection: string, name: string): Promise<Viewer | null>;
  /** The connection's bot account id, or null. */
  botOf(connection: string): Promise<string | null>;
  mayAdjust(role: Role | undefined, currency: StoredCurrency): boolean;
  announce(changes: readonly Change[]): void;
}

const unitOf = (currency: StoredCurrency, amount: number) =>
  amount === 1 ? currency.singular : currency.plural;
const labels = (currency: StoredCurrency, amount: number) => ({
  currency: currency.name,
  unit: unitOf(currency, amount),
});
const viewerOnly = ({
  id,
  login,
  displayName,
  platform,
  connection,
}: RunInput['user']): Viewer => ({
  id,
  login,
  displayName,
  platform,
  connection,
});

const word = (value: unknown) => (typeof value === 'string' ? value : undefined);
const viewerArg = (value: unknown) => value as Viewer | undefined;
/** A number, or `'all'` from the Amount type. */
const amountArg = (value: unknown): number | 'all' => (value === 'all' ? 'all' : Number(value));

export function createChatCommands(deps: ChatDeps): {
  commands: Record<string, { info: CommandInfo; run: (input: RunInput) => Promise<RunResult> }>;
  types: Record<string, { info: TypeInfo; parse: (input: ParseInput) => ParseResult }>;
} {
  const { db } = deps;

  /** The named currency, or the default; undefined when there is none to use. */
  const resolve = async (name: unknown): Promise<StoredCurrency | undefined> => {
    const typed = word(name);
    if (typed !== undefined) {
      const matched = matchCurrency(db, typed);
      return matched.kind === 'found' ? matched.currency : undefined;
    }
    const id = await deps.defaultCurrency();
    const currency = id === null ? undefined : findCurrency(db, id);
    return currency?.archived === false ? currency : undefined;
  };

  const balance = (currency: StoredCurrency, viewer: Viewer) =>
    balanceOf(db, currency.id, viewer.platform, viewer.id);

  const showOther = (currency: StoredCurrency, viewer: Viewer): RunResult => {
    const amount = balance(currency, viewer);
    return {
      outcome: 'done',
      reply: 'other',
      values: { ...labels(currency, amount), amount, viewer: viewer.displayName },
    };
  };

  const points = async ({ sub, args, user }: RunInput): Promise<RunResult> => {
    const actor: Actor = { kind: 'viewer', viewer: viewerOnly(user) };
    if (sub === null) {
      const first = word(args.currency);
      const target = viewerArg(args.user);
      const unknown: RunResult = { outcome: 'refused', reply: 'unknown', values: { word: first } };
      const own = (currency: StoredCurrency): RunResult => {
        const amount = balance(currency, viewerOnly(user));
        return { outcome: 'done', reply: 'own', values: { ...labels(currency, amount), amount } };
      };
      const named =
        first === undefined || first.startsWith('@') ? undefined : matchCurrency(db, first);
      if (named?.kind === 'archived') {
        // The Currency type's text: one "{currency} is archived." to edit.
        return {
          outcome: 'refused',
          problem: { type: 'currency:currency', key: 'archived' },
          values: { word: first, currency: named.currency.name },
        };
      }
      if (target !== undefined) {
        // Two words: the currency, then the viewer.
        return named?.kind === 'found' ? showOther(named.currency, target) : unknown;
      }
      if (named?.kind === 'found') return own(named.currency);
      const fallback = await resolve(undefined);
      if (fallback === undefined) return { outcome: 'refused' };
      if (first === undefined) return own(fallback);
      const found = await deps.findViewer(user.connection, first.replace(/^@/, ''));
      return found === null ? unknown : showOther(fallback, found);
    }

    const currency = await resolve(args.currency);
    const target = viewerArg(args.user);
    if (currency === undefined || target === undefined) return { outcome: 'refused' };
    if (!deps.mayAdjust(panelRoleOf(user.badges), currency)) {
      return { outcome: 'refused', reply: 'notAllowed', values: { currency: currency.name } };
    }
    const op = { currency: currency.id, actor, keep: true, viewer: target };
    const now = Date.now();
    const done = (reply: string, moved: number, after: number, extra: Partial<RunResult> = {}) => ({
      outcome: 'done' as const,
      reply,
      values: {
        ...labels(currency, moved),
        amount: moved,
        viewer: target.displayName,
        balance: after,
      },
      ...extra,
    });
    switch (sub) {
      case 'add': {
        const added = add(db, { ...op, amount: Number(args.amount) }, now);
        if (!added.ok) {
          return {
            outcome: 'refused',
            reply: 'tooLarge',
            values: { ...labels(currency, 2), viewer: target.displayName },
          };
        }
        deps.announce(added.changes);
        return done('added', Number(args.amount), added.balance);
      }
      case 'remove': {
        if (balance(currency, target) === 0) {
          return {
            outcome: 'refused',
            reply: 'nothing',
            values: { ...labels(currency, 0), viewer: target.displayName },
          };
        }
        const typed = amountArg(args.amount);
        const removed = remove(db, { ...op, amount: typed === 'all' ? MAX_AMOUNT : typed }, now);
        deps.announce(removed.changes);
        const moved = -(removed.changes[0]?.delta ?? 0);
        return done('removed', moved, removed.balance, { args: { amount: moved } });
      }
      case 'set': {
        const set = setBalance(db, { ...op, amount: Number(args.amount) }, now);
        deps.announce(set.changes);
        return {
          outcome: 'done',
          reply: 'set',
          values: {
            ...labels(currency, set.balance),
            viewer: target.displayName,
            balance: set.balance,
          },
        };
      }
      default:
        return { outcome: 'refused' };
    }
  };

  const top = async ({ args }: RunInput): Promise<RunResult> => {
    const currency = await resolve(args.currency);
    if (currency === undefined) return { outcome: 'refused' };
    const entries = topOf(db, currency.id, 5);
    if (entries.length === 0) {
      return { outcome: 'done', reply: 'empty', values: labels(currency, 0) };
    }
    return {
      outcome: 'done',
      reply: 'list',
      values: { currency: currency.name },
      lists: {
        list: {
          reply: 'place',
          items: entries.map((entry) => ({
            rank: entry.rank,
            viewer: entry.user.displayName,
            amount: entry.amount,
            unit: unitOf(currency, entry.amount),
          })),
        },
      },
    };
  };

  const give = async ({ args, user }: RunInput): Promise<RunResult> => {
    const currency = await resolve(args.currency);
    const target = viewerArg(args.user);
    if (currency === undefined || target === undefined) return { outcome: 'refused' };
    const from = viewerOnly(user);
    const refused = (reply: string, values: Record<string, unknown> = {}): RunResult => ({
      outcome: 'refused',
      reply,
      values: { ...labels(currency, 2), ...values },
    });
    if (!currency.gifts) return refused('giftsOff');
    if (target.platform === from.platform && target.id === from.id) return refused('self');
    if (target.id === (await deps.botOf(user.connection))) return refused('bot');
    const have = balance(currency, from);
    const typed = amountArg(args.amount);
    const amount = typed === 'all' ? have : typed;
    if (amount < 1 || amount > have) {
      return refused('notEnough', { ...labels(currency, have), balance: have });
    }
    const moved = transfer(
      db,
      { currency: currency.id, actor: { kind: 'viewer', viewer: from }, from, to: target, amount },
      Date.now(),
    );
    if (!moved.ok) {
      if (moved.error === 'not-enough') {
        return refused('notEnough', { ...labels(currency, moved.balance), balance: moved.balance });
      }
      return refused(moved.error === 'same-viewer' ? 'self' : 'tooLarge', {
        viewer: target.displayName,
      });
    }
    deps.announce(moved.changes);
    return {
      outcome: 'done',
      reply: 'given',
      values: { ...labels(currency, amount), amount, viewer: target.displayName },
      args: { amount },
    };
  };

  return {
    commands: {
      'currency:points': { info: POINTS_INFO, run: points },
      'currency:top': { info: TOP_INFO, run: top },
      'currency:give': { info: GIVE_INFO, run: give },
    },
    types: {
      'currency:currency': {
        info: CURRENCY_TYPE,
        parse: ({ text: typed }) => {
          const matched = matchCurrency(db, typed);
          switch (matched.kind) {
            case 'found':
              return { ok: true, value: matched.currency.name };
            case 'archived':
              return {
                ok: false,
                problem: 'archived',
                values: { currency: matched.currency.name },
              };
            case 'none':
              return { ok: false, problem: 'unknown' };
          }
        },
      },
      'currency:amount': {
        info: AMOUNT_TYPE,
        parse: ({ text: typed }) => {
          if (typed.toLowerCase() === 'all') return { ok: true, value: 'all' };
          if (!/^-?(\d+\.?\d*|\.\d+)$/.test(typed)) return { ok: false, problem: 'notAnAmount' };
          const amount = Number(typed);
          if (!Number.isInteger(amount)) return { ok: false, problem: 'notWhole' };
          if (amount < 1) return { ok: false, problem: 'tooSmall', values: { min: 1 } };
          return amount > MAX_AMOUNT
            ? { ok: false, problem: 'tooLarge', values: { max: MAX_AMOUNT.toLocaleString('en') } }
            : { ok: true, value: amount };
        },
      },
    },
  };
}
