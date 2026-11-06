import { describe, expect, it } from 'vitest';
import { createCurrency, currencyInput, mod, owner, panel, start } from './helpers.ts';

describe('currencies', () => {
  it('the first currency becomes the default', async () => {
    const harness = await start();
    expect((await harness.call('currency.settings')).defaultCurrency).toBeNull();
    const petals = await createCurrency(harness, 'Petals');
    await createCurrency(harness, 'Seeds');
    expect((await harness.call('currency.settings')).defaultCurrency).toBe(petals);
    const listed = await harness.call('currency.currencies');
    expect(listed.map((c) => [c.name, c.isDefault])).toEqual([
      ['Petals', true],
      ['Seeds', false],
    ]);
    await expect(harness.call('currency.currencyChoices')).resolves.toEqual([
      { value: petals, label: 'Petals' },
      { value: expect.any(String) as string, label: 'Seeds' },
    ]);
    await harness.stop();
  });

  it("the default can't be archived", async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    const archived = await harness.call('currency.archive', { id: petals });
    expect(archived).toMatchObject({ ok: false, error: { code: 'currency-is-default' } });
    const seeds = await createCurrency(harness, 'Seeds');
    await expect(harness.call('currency.archive', { id: seeds })).resolves.toEqual({ ok: true });
    const choices = await harness.call('currency.currencyChoices');
    expect(choices.map((c) => c.label)).toEqual(['Petals']);
    await harness.stop();
  });

  it('delete needs an archived currency', async () => {
    const harness = await start();
    await createCurrency(harness, 'Petals');
    const seeds = await createCurrency(harness, 'Seeds');
    const refused = await harness.call('currency.remove', { id: seeds });
    expect(refused).toMatchObject({ ok: false, error: { code: 'currency-not-archived' } });
    await harness.call('currency.archive', { id: seeds });
    await expect(harness.call('currency.remove', { id: seeds })).resolves.toEqual({ ok: true });
    const missing = await harness.call('currency.remove', { id: seeds });
    expect(missing).toMatchObject({ ok: false, error: { code: 'currency-not-found' } });
    await harness.stop();
  });

  it('a mod-created currency lets mods adjust', async () => {
    const harness = await start();
    await panel(harness, 'currency.create', currencyInput('Beans', { modsAdjust: false }), mod);
    const [beans] = await harness.call('currency.currencies');
    expect(beans?.modsAdjust).toBe(true);
    await harness.stop();
  });

  it('an owner chooses whether mods adjust', async () => {
    const harness = await start();
    await panel(harness, 'currency.create', currencyInput('Beans', { modsAdjust: false }), owner);
    harness.setPermission('currency.editCurrencies', true);
    await panel(harness, 'currency.create', currencyInput('Peas', { modsAdjust: false }), mod);
    const listed = await harness.call('currency.currencies');
    expect(listed.map((c) => [c.name, c.modsAdjust])).toEqual([
      ['Beans', false],
      ['Peas', false],
    ]);
    await harness.stop();
  });

  it('creating needs Create currencies', async () => {
    const harness = await start();
    harness.setPermission('currency.createCurrencies', false);
    const refused = await panel(harness, 'currency.create', currencyInput('Beans'), mod);
    expect(refused).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    await harness.stop();
  });

  it('editing needs Edit and delete currencies', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    const edit = { id: petals, ...currencyInput('Petalz') };
    const refused = await panel(harness, 'currency.update', edit, mod);
    expect(refused).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    expect(
      await panel(harness, 'currency.updateSettings', { retentionDays: 30 }, mod),
    ).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    harness.setPermission('currency.editCurrencies', true);
    await expect(panel(harness, 'currency.update', edit, mod)).resolves.toEqual({ ok: true });
    const taken = await harness.call('currency.update', {
      id: await createCurrency(harness, 'Seeds'),
      ...currencyInput('PETALZ'),
    });
    expect(taken).toMatchObject({ ok: false, error: { code: 'currency-name-taken' } });
    await harness.stop();
  });

  it('settings fill defaults and drop an archived default', async () => {
    const harness = await start();
    await expect(harness.call('currency.settings')).resolves.toEqual({
      defaultCurrency: null,
      retentionDays: 365,
      ignoreNames: ['streamelements', 'nightbot', 'streamlabs', 'moobot', 'fossabot'],
    });
    const petals = await createCurrency(harness, 'Petals');
    const seeds = await createCurrency(harness, 'Seeds');
    await harness.call('currency.archive', { id: seeds });
    const archived = await harness.call('currency.updateSettings', { defaultCurrency: seeds });
    expect(archived).toMatchObject({ ok: false, error: { code: 'currency-archived' } });
    const unknown = await harness.call('currency.updateSettings', { defaultCurrency: 'nope' });
    expect(unknown).toMatchObject({ ok: false, error: { code: 'currency-not-found' } });
    await harness.call('currency.restore', { id: seeds });
    await harness.call('currency.updateSettings', {
      defaultCurrency: seeds,
      ignoreNames: ['NightBot'],
    });
    expect(await harness.call('currency.settings')).toMatchObject({
      defaultCurrency: seeds,
      ignoreNames: ['nightbot'],
    });
    await harness.call('currency.updateSettings', { defaultCurrency: petals });
    await harness.call('currency.archive', { id: seeds });
    await harness.call('currency.updateSettings', { defaultCurrency: seeds }); // refused
    expect((await harness.call('currency.settings')).defaultCurrency).toBe(petals);
    await harness.stop();
  });

  it('every change emits currency.changed', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    await harness.call('currency.update', { id: petals, ...currencyInput('Petalz') });
    const seeds = await createCurrency(harness, 'Seeds');
    await harness.call('currency.archive', { id: seeds });
    await harness.call('currency.restore', { id: seeds });
    await harness.call('currency.updateSettings', { retentionDays: 30 });
    await harness.idle();
    expect(harness.events.filter((e) => e.name === 'currency.changed')).toHaveLength(6);
    await harness.stop();
  });
});

describe('page rules', () => {
  it("the default can't be cleared while currencies exist", async () => {
    const harness = await start();
    await createCurrency(harness, 'Petals');
    await expect(
      panel(harness, 'currency.updateSettings', { defaultCurrency: null }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'default-required' } });
    await harness.stop();
  });

  it('unclaimed changes need adjust rights', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals', { modsAdjust: false });
    const row = { currency: petals, platform: 'twitch', login: 'kim' };
    await expect(panel(harness, 'currency.removeUnclaimed', row, mod)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    await panel(harness, 'currency.update', {
      ...currencyInput('Petals'),
      id: petals,
      modsAdjust: true,
    });
    await expect(panel(harness, 'currency.removeUnclaimed', row, mod)).resolves.toMatchObject({
      ok: false,
      error: { code: 'unclaimed-not-found' },
    });
    await harness.stop();
  });
});
