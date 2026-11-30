import { afterEach, describe, expect, it, vi } from 'vitest';
import { balanceEvents, createCurrency, kim, mod, owner, panel, robin, start } from './helpers.ts';

const DAY = 86_400_000;

afterEach(() => {
  vi.useRealTimers();
});

describe('balances', () => {
  it('steps fail on an archived currency', async () => {
    const harness = await start();
    await createCurrency(harness, 'Petals');
    const seeds = await createCurrency(harness, 'Seeds');
    await harness.call('currency.add', { currency: seeds, viewer: robin, amount: 5 });
    await harness.call('currency.archive', { id: seeds });
    await harness.idle();
    const before = balanceEvents(harness).length;
    for (const step of ['currency.add', 'currency.spend', 'currency.set'] as const) {
      const result = await harness.call(step, { currency: seeds, viewer: robin, amount: 1 });
      expect(result).toMatchObject({ ok: false, error: { code: 'currency-archived' } });
    }
    const moved = await harness.call('currency.transfer', {
      currency: seeds,
      from: robin,
      to: kim,
      amount: 1,
    });
    expect(moved).toMatchObject({ ok: false, error: { code: 'currency-archived' } });
    const missing = await harness.call('currency.add', {
      currency: 'nope',
      viewer: robin,
      amount: 1,
    });
    expect(missing).toMatchObject({ ok: false, error: { code: 'currency-not-found' } });
    await harness.idle();
    expect(balanceEvents(harness)).toHaveLength(before);
    // Still readable, and restoring brings the balance back.
    await expect(
      harness.call('currency.balance', { currency: seeds, viewer: robin }),
    ).resolves.toEqual({ ok: true, balance: 5 });
    await harness.call('currency.restore', { id: seeds });
    await expect(
      harness.call('currency.spend', { currency: seeds, viewer: robin, amount: 5 }),
    ).resolves.toEqual({ ok: true, balance: 0 });
    await harness.stop();
  });

  it('balanceChanged is emitted after the write', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    await harness.call('currency.add', {
      currency: petals,
      viewer: robin,
      amount: 7,
      reason: 'hi',
    });
    await harness.call('currency.transfer', { currency: petals, from: robin, to: kim, amount: 3 });
    await harness.idle();
    expect(balanceEvents(harness)).toEqual([
      {
        currency: petals,
        user: robin,
        before: 0,
        after: 7,
        delta: 7,
        kind: 'add',
        actor: { kind: 'plugin', pluginId: 'petalbot-test-caller' },
      },
      expect.objectContaining({ user: robin, after: 4, kind: 'transfer-out' }),
      expect.objectContaining({ user: kim, after: 3, kind: 'transfer-in' }),
    ]);
    const balance = await harness.call('currency.balance', { currency: petals, viewer: kim });
    expect(balance).toEqual({ ok: true, balance: 3 });
    const spent = await harness.call('currency.spend', {
      currency: petals,
      viewer: kim,
      amount: 9,
    });
    expect(spent).toMatchObject({
      ok: false,
      error: { code: 'not-enough', balance: 3, needed: 9 },
    });
    await harness.stop();
  });

  it('adjust follows the per-currency grant', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    const adjust = { currency: petals, viewer: robin, mode: 'add', amount: 5 };
    expect(await panel(harness, 'currency.adjust', adjust, mod)).toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    await expect(panel(harness, 'currency.adjust', adjust, owner)).resolves.toEqual({
      ok: true,
      balance: 5,
    });
    harness.setPermission('currency.editCurrencies', true);
    await expect(panel(harness, 'currency.adjust', adjust, mod)).resolves.toEqual({
      ok: true,
      balance: 10,
    });
    harness.setPermission('currency.editCurrencies', false);
    const beans = await createCurrency(harness, 'Beans', { modsAdjust: true });
    const remove = { currency: beans, viewer: robin, mode: 'remove', amount: 50 };
    await expect(panel(harness, 'currency.adjust', remove, mod)).resolves.toEqual({
      ok: true,
      balance: 0,
    });
    const set = { currency: beans, viewer: robin, mode: 'set', amount: 0 };
    await expect(panel(harness, 'currency.adjust', set, mod)).resolves.toEqual({
      ok: true,
      balance: 0,
    });
    await harness.stop();
  });

  it('adjust set with a stale expected fails with balance-changed and the current balance', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 12 });
    const set = { currency: petals, viewer: robin, mode: 'set', amount: 3, expected: 5 };
    expect(await panel(harness, 'currency.adjust', set, owner)).toMatchObject({
      ok: false,
      error: { code: 'balance-changed', balance: 12 },
      message: 'The balance changed to 12 meanwhile',
    });
    const fresh = { ...set, expected: 12 };
    await expect(panel(harness, 'currency.adjust', fresh, owner)).resolves.toEqual({
      ok: true,
      balance: 3,
    });
    await harness.stop();
  });

  it('adjust set without expected still sets', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 12 });
    const set = { currency: petals, viewer: robin, mode: 'set', amount: 4 };
    await expect(panel(harness, 'currency.adjust', set, owner)).resolves.toEqual({
      ok: true,
      balance: 4,
    });
    await harness.stop();
  });

  it('history records who adjusted', async () => {
    const harness = await start();
    harness.setPermission('currency.editCurrencies', true);
    const petals = await createCurrency(harness, 'Petals');
    await panel(
      harness,
      'currency.adjust',
      { currency: petals, viewer: robin, mode: 'set', amount: 9, reason: 'fix' },
      mod,
    );
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 1 });
    const listed = await harness.call('currency.history', {
      currency: petals,
      viewer: { platform: 'twitch', id: 'u1' },
    });
    expect(
      listed.entries.map((entry) => [entry.kind, entry.delta, entry.actor.kind, entry.reason]),
    ).toEqual([
      ['add', 1, 'plugin', null],
      ['set', 9, 'user', 'fix'],
    ]);
    expect(listed.entries[1]?.actor).toEqual({ kind: 'user', user: mod });
    await harness.stop();
  });

  it('adjust entries survive retention', async () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 1, 12) });
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    await panel(
      harness,
      'currency.adjust',
      { currency: petals, viewer: robin, mode: 'add', amount: 2 },
      owner,
    );
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 1 });
    vi.setSystemTime(Date.now() + 366 * DAY);
    await vi.advanceTimersByTimeAsync(DAY);
    const listed = await harness.call('currency.history', {
      currency: petals,
      viewer: { platform: 'twitch', id: 'u1' },
    });
    expect(listed.entries.map((entry) => entry.delta)).toEqual([2]);
    await harness.stop();
  });

  it('balance and top without a currency use the default', async () => {
    const harness = await start();
    await expect(harness.call('currency.balance', { viewer: robin })).resolves.toMatchObject({
      ok: false,
      error: { code: 'currency-not-found' },
    });
    const petals = await createCurrency(harness, 'Petals');
    await createCurrency(harness, 'Seeds');
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 4 });
    await expect(harness.call('currency.balance', { viewer: robin })).resolves.toEqual({
      ok: true,
      balance: 4,
    });
    const top = await harness.call('currency.top', {});
    expect(top).toMatchObject({ ok: true, entries: [{ user: robin, amount: 4 }] });
    await harness.stop();
  });

  it('lists the top viewers', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 1 });
    await harness.call('currency.add', { currency: petals, viewer: kim, amount: 3 });
    const top = await harness.call('currency.top', { currency: petals, limit: 5 });
    expect(top).toEqual({
      ok: true,
      entries: [
        { rank: 1, user: kim, amount: 3 },
        { rank: 2, user: robin, amount: 1 },
      ],
    });
    await harness.stop();
  });
});
