/**
 * The counter's contract: everything other code may know about the plugin.
 *
 * Runs everywhere: in Node (the server and other plugins), in the panel and in the overlay
 * host. It therefore imports only zod and @petalbot/sdk, never server code such as the Drizzle
 * schema. Names are always qualified ("counter.changed"), here and everywhere else.
 *
 * Guide: docs/plugin-guide.md#3-the-contract.
 * Read next: src/db/schema.ts.
 */
import { z } from 'zod';
import { Choices, Result, defineFailure, choice, defineContract } from '@petalbot/sdk';

/**
 * One counter, as clients see it.
 *
 * Deliberately separate from the Drizzle table (src/db/schema.ts): the table is a server detail
 * that can change (new columns, renames) without breaking anyone who depends on this contract.
 * The server maps rows to this shape in one small function (`toCounter`). See
 * docs/plugin-guide.md#3-the-contract.
 */
export const Counter = z.object({
  id: z.string(),
  name: z.string(),
  value: z.number().int(),
  /** How much one click adds: the `step` setting, the same for every counter. */
  step: z.number().int().min(1),
});
export type Counter = z.output<typeof Counter>;

/** The input of every RPC that acts on one counter. */
// choice() gives flows (and forms) a dropdown of the counters.
const CounterRef = z.object({ counter: choice('counter.options').min(1).max(64) });

export const counterNotFound = defineFailure({
  code: 'counter-not-found',
  reason: 'not-found',
  details: z.object({ counterId: z.string() }),
});

export const counterContract = defineContract({
  id: 'counter',
  // Must equal the package.json version. A breaking change to this contract is a major bump.
  version: '4.2.3',

  // Settings live in the contract, so the panel and the tests see their type. Give every field
  // a default: a fresh install starts without any stored settings.
  settings: z.object({
    step: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(1)
      .meta({ title: 'Step', description: 'How much one click adds' }),
  }),

  events: {
    // A counter's value changed. Exposed to overlays too, so the OBS display updates live.
    changed: {
      schema: z.object({
        counter: choice('counter.options'),
        value: z.number().int(),
        by: z.string(),
      }),
      expose: ['panel', 'overlay'],
      // `flow` makes the event a flow trigger; `filter` lets a flow pick one counter.
      flow: { label: 'Counter changed', filter: ['counter'] },
    },
    // Counters were created or removed, or the step changed. Lists refresh when this arrives,
    // and the overlay notices its counter is gone.
    listChanged: { schema: z.object({}), expose: ['panel', 'overlay'] },
  },

  rpc: {
    // `kind: 'query'` marks a read: clients get useQuery for it and may repeat it freely (on
    // mount, on focus, after events). Everything without a kind is a mutation (useMutation).
    // RPCs without `input` take none: callers write ctx.call('counter.list').
    list: { kind: 'query', output: z.array(Counter), expose: { panel: 'mod' } },
    // The values behind choice('counter.options') below: [{ value: id, label: name }].
    // choice() only accepts queries.
    options: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
    // null rather than an error: a widget or overlay may point at a counter deleted since
    // (see docs/plugin-guide.md#11-when-to-use-what, Result vs. throwing).
    get: {
      kind: 'query',
      input: CounterRef,
      output: Counter.nullable(),
      expose: { panel: 'mod', overlay: true },
      flow: { label: 'Counter' },
    },
    // Result: "not found" is an expected outcome the caller handles, not a crash.
    increment: {
      input: CounterRef,
      output: Result(z.object({ counter: Counter }), [counterNotFound]),
      expose: { panel: 'mod' },
      flow: { label: 'Increment counter' },
    },
    reset: {
      input: CounterRef,
      output: Result(z.object({ counter: Counter }), [counterNotFound]),
      expose: { panel: 'mod' },
      flow: { label: 'Reset counter' },
    },
    create: {
      input: z.object({ name: z.string().trim().min(1).max(40) }),
      output: Counter,
      expose: { panel: 'owner' },
    },
    remove: {
      input: CounterRef,
      output: Result(z.object({}), [counterNotFound]),
      expose: { panel: 'owner' },
    },
  },

  widgets: {
    // One dashboard widget per counter: the user picks which one when placing it.
    value: {
      config: z.object({
        counter: choice('counter.options').describe('Which counter this widget shows'),
      }),
    },
  },

  overlays: {
    display: {
      config: z.object({
        counter: choice('counter.options').describe('Counter to show'),
        size: z.enum(['small', 'medium', 'large']).default('medium'),
      }),
      // An overlay may only use what it lists here; the server enforces it.
      events: ['counter.changed', 'counter.listChanged'],
      rpc: ['counter.get'],
    },
  },
});
