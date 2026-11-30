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
    expect(choices.filter((c) => c.hidden !== true).map((c) => c.label)).toEqual(['Petals']);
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
  it('lists archived currencies as hidden choices', async () => {
    const harness = await start();
    const petals = await createCurrency(harness, 'Petals');
    const old = await createCurrency(harness, 'Old');
    await harness.call('currency.archive', { id: old });
    expect(await harness.call('currency.currencyChoices')).toEqual([
      { value: petals, label: 'Petals' },
      { value: old, label: 'Old (archived)', hidden: true },
    ]);
    await harness.stop();
  });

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

describe('import routes', () => {
  const kimViewer = {
    id: 'u2',
    login: 'kim',
    displayName: 'Kim',
    platform: 'twitch',
    connection: 'twitch:robin',
  };
  const begin = async () =>
    await start({
      chat: {
        rpc: {
          connections: () => [
            {
              id: 'twitch:robin',
              platform: 'twitch',
              channel: 'robin',
              displayName: 'Robin',
              isDefault: true,
              capabilities: [],
              platformLabel: 'Twitch',
              accent: null,
              bot: null,
            },
          ],
          findViewers: ({ names }) => ({
            ok: true,
            found: names.includes('kim') ? [kimViewer] : [],
            missing: names.filter((name) => name !== 'kim'),
          }),
        },
      },
    });
  const upload = async (
    harness: Awaited<ReturnType<typeof begin>>,
    currency: string,
    body: string,
    user = owner,
  ) =>
    await harness.kernel.routes.dispatch(
      'currency',
      new Request(`http://localhost:8080/api/p/currency/import/${currency}`, {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/json' },
      }),
      { user, sameOrigin: true },
    );
  const file = (balances: unknown[]) =>
    JSON.stringify({
      format: 'petalbot-currency',
      version: 1,
      currency: { name: 'Points', singular: 'point', plural: 'points' },
      balances,
    });

  it('import needs Import and export', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals');
    expect((await upload(harness, petals, file([]), mod)).status).toBe(403);
    await harness.stop();
  });

  it('refuses an import over 10 MiB', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals');
    expect((await upload(harness, petals, 'x'.repeat(10 * 1024 * 1024 + 1))).status).toBe(413);
    await harness.stop();
  });

  it('refuses a file that is not a currency file', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals');
    const response = await upload(harness, petals, JSON.stringify({ format: 'other' }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'invalid-file' } });
    await harness.stop();
  });

  it('previews, applies, and a first chat claims the rest', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals');
    const response = await upload(
      harness,
      petals,
      file([
        { platform: 'twitch', login: 'kim', amount: 10 },
        { platform: 'twitch', login: 'sam', amount: 4 },
      ]),
    );
    const { id } = (await response.json()) as { id: string };
    let preview: unknown;
    for (let tries = 0; tries < 20; tries += 1) {
      preview = await panel(harness, 'currency.importPreview', { id });
      if ((preview as { preview?: { phase: string } }).preview?.phase === 'ready') break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(preview).toMatchObject({ ok: true, preview: { matched: 1, unclaimed: 1 } });
    await expect(panel(harness, 'currency.importApply', { id, mode: 'add' })).resolves.toEqual({
      ok: true,
      imported: 2,
    });
    expect(harness.events.filter((e) => e.name === 'currency.balanceChanged')).toEqual([]);
    harness.emit('chat.message', {
      id: 'm1',
      source: { platform: 'twitch', connection: 'twitch:robin' },
      user: {
        id: 'u3',
        login: 'Sam',
        displayName: 'Sam',
        badges: { broadcaster: false, moderator: false, vip: false, subscriber: false },
      },
      text: 'hi',
      fromBot: false,
      timestamp: 0,
    });
    await harness.idle();
    expect(
      harness.events
        .filter((e) => e.name === 'currency.balanceChanged')
        .map((e) => e.payload as { kind: string; delta: number }),
    ).toMatchObject([{ kind: 'claim', delta: 4 }]);
    await expect(
      panel(harness, 'currency.importApply', { id, mode: 'add' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'import-expired' } });
    await harness.stop();
  });

  it('the repaired default is stored', async () => {
    const harness = await start();
    const seeds = await createCurrency(harness, 'Seeds');
    harness.storage.kv.set('currency', 'settings', { defaultCurrency: null });
    expect((await harness.call('currency.settings')).defaultCurrency).toBe(seeds);
    await createCurrency(harness, 'Apples');
    expect((await harness.call('currency.settings')).defaultCurrency).toBe(seeds);
    await harness.stop();
  });

  it('importApply refuses without transfer', async () => {
    const harness = await start();
    harness.setPermission('currency.transfer', false);
    await expect(
      panel(harness, 'currency.importApply', { id: 'x', mode: 'add' }, mod),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    await harness.stop();
  });
});
