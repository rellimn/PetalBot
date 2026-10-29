/**
 * The currency plugin in a harness with fake chat, stream, commands and core.
 */
import { createTestHarness, type HarnessOptions } from '@petalbot/testing';
import type { chatContract } from '@petalbot-plugin/chat/contract';
import type { commandsContract } from '@petalbot-plugin/commands/contract';
import type { streamContract } from '@petalbot-plugin/stream/contract';
import type { currencyContract } from '../src/contract.ts';
import type { coreContract } from '@petalbot/sdk';
import { type PanelUser, type Viewer } from '@petalbot/sdk';
import plugin from '../src/server.ts';
import { CurrencyInput } from '../src/model.ts';

export const owner: PanelUser = { id: 'u-owner', name: 'robin', role: 'owner' };
export const mod: PanelUser = { id: 'u-mod', name: 'mia', role: 'mod' };

type Options = HarnessOptions<
  typeof currencyContract,
  [typeof chatContract, typeof streamContract, typeof commandsContract, typeof coreContract],
  []
>;

/** Unfaked dependency RPCs throw when called. */
export const start = async (fakes: Options['fakes'] = {}) =>
  await createTestHarness(plugin, { fakes });
export type Harness = Awaited<ReturnType<typeof start>>;

/** Calls an RPC as a panel user (skips the gateway, so the handler's own checks run). */
export const panel = async (harness: Harness, name: string, input: unknown, user = owner) =>
  await harness.kernel.callFromClient(name, input, { kind: 'panel', user });

export const currencyInput = (name: string, patch: Partial<CurrencyInput> = {}) => ({
  ...CurrencyInput.parse({ name, singular: name.toLowerCase(), plural: `${name.toLowerCase()}s` }),
  ...patch,
});

/** Creates a currency as the owner and answers its id. */
export const createCurrency = async (harness: Harness, name: string, patch = {}) => {
  const created = await harness.call('currency.create', currencyInput(name, patch));
  if (!created.ok) throw new Error(`could not create ${name}`);
  return created.id;
};

export const robin: Viewer = {
  id: 'u1',
  login: 'robin',
  displayName: 'Robin',
  platform: 'twitch',
  connection: 'twitch:robin',
};
export const kim: Viewer = { ...robin, id: 'u2', login: 'kim', displayName: 'Kim' };

/** The `currency.balanceChanged` payloads so far. */
export const balanceEvents = (harness: Harness) =>
  harness.events
    .filter((event) => event.name === 'currency.balanceChanged')
    .map((event) => event.payload as Record<string, unknown>);
