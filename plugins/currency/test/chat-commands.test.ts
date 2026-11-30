import { describe, expect, it } from 'vitest';
import { fail, type Viewer } from '@petalbot/sdk';
import { viewerNotFound } from '@petalbot-plugin/chat/contract';
import { createCurrency, kim, robin, start, type Harness } from './helpers.ts';

const bot = { id: 'b1', login: 'petalbot', displayName: 'PetalBot' };
const known: Record<string, Viewer> = {
  robin,
  kim,
  petals: { ...robin, id: 'u3', login: 'petals', displayName: 'Petals' },
};

const begin = async () =>
  await start({
    chat: {
      rpc: {
        findViewer: ({ name }) => {
          const found = known[name.replace(/^@/, '').toLowerCase()];
          return found === undefined
            ? fail(viewerNotFound, { name }, 'no such viewer')
            : { ok: true, ...found };
        },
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
            bot,
          },
        ],
      },
    },
  });

type Role = 'viewer' | 'mod' | 'broadcaster';
const badges = (role: Role) => ({
  broadcaster: role === 'broadcaster',
  moderator: role === 'mod',
  vip: false,
  subscriber: false,
});

const run = async (
  harness: Harness,
  key: string,
  sub: string | null,
  args: Record<string, unknown>,
  as: Viewer = robin,
  role: Role = 'viewer',
) => {
  const handle = harness.provider('commands.pluginCommand', key);
  if (handle === undefined) throw new Error(`${key} isn't provided`);
  return await handle.call('run', {
    sub,
    args,
    user: { ...as, badges: badges(role) },
    message: { id: 'm1', text: '!x' },
  });
};

const parse = async (harness: Harness, type: string, text: string) => {
  const handle = harness.provider('commands.argumentType', type);
  if (handle === undefined) throw new Error(`${type} isn't provided`);
  return await handle.call('parse', { text, user: robin, connection: 'twitch:robin' });
};

const balance = async (harness: Harness, currency: string, viewer: Viewer) => {
  const answer = await harness.call('currency.balance', { currency, viewer });
  return answer.ok ? answer.balance : -1;
};

const PETALS = { singular: 'petal', plural: 'petals' };

describe('argument types', () => {
  it('parses a currency by name, singular or plural', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Petals', PETALS);
    for (const text of ['PETALS', 'petal']) {
      await expect(parse(harness, 'currency:currency', text)).resolves.toEqual({
        ok: true,
        value: 'Petals',
      });
    }
    await expect(parse(harness, 'currency:currency', 'beans')).resolves.toEqual({
      ok: false,
      problem: 'unknown',
    });
    await harness.stop();
  });

  it('an archived currency is the archived problem', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Main');
    const seeds = await createCurrency(harness, 'Seeds');
    await harness.call('currency.archive', { id: seeds });
    await expect(parse(harness, 'currency:currency', 'seeds')).resolves.toEqual({
      ok: false,
      problem: 'archived',
      values: { currency: 'Seeds' },
    });
    await harness.stop();
  });

  it('parses amounts and all', async () => {
    const harness = await begin();
    await expect(parse(harness, 'currency:amount', '500')).resolves.toEqual({
      ok: true,
      value: 500,
    });
    await expect(parse(harness, 'currency:amount', 'ALL')).resolves.toEqual({
      ok: true,
      value: 'all',
    });
    for (const [text, problem] of [
      ['0', 'tooSmall'],
      ['-3', 'tooSmall'],
      ['1.5', 'notWhole'],
      ['abc', 'notAnAmount'],
      ['5x', 'notAnAmount'],
    ]) {
      await expect(parse(harness, 'currency:amount', text ?? '')).resolves.toMatchObject({
        ok: false,
        problem,
      });
    }
    await expect(parse(harness, 'currency:amount', '99999999999999999')).resolves.toEqual({
      ok: false,
      problem: 'tooLarge',
      values: { max: '9,007,199,254,740,991' },
    });
    await harness.stop();
  });

  it('every declared problem has a template', async () => {
    const harness = await begin();
    for (const type of ['currency:currency', 'currency:amount']) {
      const info = harness.provider('commands.argumentType', type)?.info;
      expect(Object.keys(info?.problems ?? {}).length).toBeGreaterThan(0);
      for (const problem of Object.values(info?.problems ?? {})) {
        expect(problem.template.length).toBeGreaterThan(0);
      }
    }
    await harness.stop();
  });
});

describe('!points', () => {
  it('answers your own balance in the default currency', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Petals', PETALS);
    await expect(run(harness, 'currency:points', null, {})).resolves.toEqual({
      outcome: 'done',
      reply: 'own',
      values: { currency: 'Petals', amount: 0, unit: 'petals' },
    });
    await harness.stop();
  });

  it('one word naming a currency shows yours in it', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Main');
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 1 });
    await expect(run(harness, 'currency:points', null, { currency: 'petal' })).resolves.toEqual({
      outcome: 'done',
      reply: 'own',
      values: { currency: 'Petals', amount: 1, unit: 'petal' },
    });
    await harness.stop();
  });

  it('one word naming a viewer shows theirs', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await harness.call('currency.add', { currency: petals, viewer: kim, amount: 4 });
    await expect(run(harness, 'currency:points', null, { currency: 'kim' })).resolves.toEqual({
      outcome: 'done',
      reply: 'other',
      values: { currency: 'Petals', amount: 4, unit: 'petals', viewer: 'Kim' },
    });
    await harness.stop();
  });

  it('@ forces a viewer', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    const name = known.petals;
    if (name === undefined) throw new Error('fixture');
    await harness.call('currency.add', { currency: petals, viewer: name, amount: 2 });
    await expect(
      run(harness, 'currency:points', null, { currency: '@petals' }),
    ).resolves.toMatchObject({
      reply: 'other',
      values: { viewer: 'Petals', amount: 2 },
    });
    await harness.stop();
  });

  it('two words are currency then viewer', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Main');
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await harness.call('currency.add', { currency: petals, viewer: kim, amount: 9 });
    await expect(
      run(harness, 'currency:points', null, { currency: 'petals', user: kim }),
    ).resolves.toMatchObject({ reply: 'other', values: { currency: 'Petals', amount: 9 } });
    await expect(
      run(harness, 'currency:points', null, { currency: 'beans', user: kim }),
    ).resolves.toEqual({ outcome: 'refused', reply: 'unknown', values: { word: 'beans' } });
    await harness.stop();
  });

  it('an unknown word answers unknown', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Petals', PETALS);
    await expect(run(harness, 'currency:points', null, { currency: 'nobody' })).resolves.toEqual({
      outcome: 'refused',
      reply: 'unknown',
      values: { word: 'nobody' },
    });
    await harness.stop();
  });

  it('stays silent without currencies', async () => {
    const harness = await begin();
    await expect(run(harness, 'currency:points', null, {})).resolves.toEqual({
      outcome: 'refused',
    });
    await expect(run(harness, 'currency:top', null, {})).resolves.toEqual({ outcome: 'refused' });
    await expect(run(harness, 'currency:give', null, { user: kim, amount: 1 })).resolves.toEqual({
      outcome: 'refused',
    });
    await harness.stop();
  });
});

describe('!points add/remove/set', () => {
  it('a mod adjusts when the currency allows it', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', { ...PETALS, modsAdjust: true });
    await expect(
      run(harness, 'currency:points', 'add', { user: kim, amount: 5 }, robin, 'mod'),
    ).resolves.toEqual({
      outcome: 'done',
      reply: 'added',
      values: { currency: 'Petals', amount: 5, unit: 'petals', viewer: 'Kim', balance: 5 },
    });
    await expect(
      run(harness, 'currency:points', 'set', { user: kim, amount: 1 }, robin, 'mod'),
    ).resolves.toMatchObject({ reply: 'set', values: { balance: 1, unit: 'petal' } });
    const listed = await harness.call('currency.history', {
      currency: petals,
      viewer: { platform: 'twitch', id: kim.id },
    });
    expect(listed.entries.map((entry) => [entry.kind, entry.actor.kind])).toEqual([
      ['set', 'viewer'],
      ['add', 'viewer'],
    ]);
    await harness.stop();
  });

  it('a mod without the grant gets notAllowed and nothing changes', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await expect(
      run(harness, 'currency:points', 'add', { user: kim, amount: 5 }, robin, 'mod'),
    ).resolves.toEqual({ outcome: 'refused', reply: 'notAllowed', values: { currency: 'Petals' } });
    expect(await balance(harness, petals, kim)).toBe(0);
    await harness.stop();
  });

  it('the broadcaster always may', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await run(harness, 'currency:points', 'add', { user: kim, amount: 5 }, robin, 'broadcaster');
    expect(await balance(harness, petals, kim)).toBe(5);
    await harness.stop();
  });

  it('remove all empties the balance', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await harness.call('currency.add', { currency: petals, viewer: kim, amount: 30 });
    await expect(
      run(harness, 'currency:points', 'remove', { user: kim, amount: 'all' }, robin, 'broadcaster'),
    ).resolves.toEqual({
      outcome: 'done',
      reply: 'removed',
      values: { currency: 'Petals', amount: 30, unit: 'petals', viewer: 'Kim', balance: 0 },
      args: { amount: 30 },
    });
    expect(await balance(harness, petals, kim)).toBe(0);
    await harness.stop();
  });
});

describe('!give', () => {
  it('gives to another viewer and records both sides', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 10 });
    await expect(run(harness, 'currency:give', null, { user: kim, amount: 4 })).resolves.toEqual({
      outcome: 'done',
      reply: 'given',
      values: { currency: 'Petals', amount: 4, unit: 'petals', viewer: 'Kim' },
      args: { amount: 4 },
    });
    expect(await balance(harness, petals, robin)).toBe(6);
    expect(await balance(harness, petals, kim)).toBe(4);
    await harness.stop();
  });

  it("refuses gifts the currency doesn't allow", async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', { ...PETALS, gifts: false });
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 10 });
    await expect(run(harness, 'currency:give', null, { user: kim, amount: 4 })).resolves.toEqual({
      outcome: 'refused',
      reply: 'giftsOff',
      values: { currency: 'Petals', unit: 'petals' },
    });
    await harness.stop();
  });

  it('refuses yourself and the bot', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 10 });
    await expect(
      run(harness, 'currency:give', null, { user: { ...robin, login: 'x' }, amount: 1 }),
    ).resolves.toMatchObject({ outcome: 'refused', reply: 'self' });
    const theBot = { ...bot, platform: 'twitch', connection: 'twitch:robin' };
    await expect(
      run(harness, 'currency:give', null, { user: theBot, amount: 1 }),
    ).resolves.toMatchObject({ outcome: 'refused', reply: 'bot' });
    expect(await balance(harness, petals, robin)).toBe(10);
    await harness.stop();
  });

  it('refuses more than you have and all with nothing', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 1 });
    await expect(run(harness, 'currency:give', null, { user: kim, amount: 5 })).resolves.toEqual({
      outcome: 'refused',
      reply: 'notEnough',
      values: { currency: 'Petals', unit: 'petal', balance: 1 },
    });
    await expect(
      run(harness, 'currency:give', null, { user: robin, amount: 'all' }, kim),
    ).resolves.toMatchObject({ reply: 'notEnough', values: { balance: 0 } });
    await harness.stop();
  });

  it('gives everything with all', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 120 });
    await expect(
      run(harness, 'currency:give', null, { user: kim, amount: 'all' }),
    ).resolves.toMatchObject({ outcome: 'done', args: { amount: 120 } });
    expect(await balance(harness, petals, kim)).toBe(120);
    await harness.stop();
  });

  it('a renamed viewer keeps their balance', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    const old = { ...kim, id: 'u7', login: 'oldname', displayName: 'OldName' };
    await harness.call('currency.add', { currency: petals, viewer: old, amount: 3 });
    await harness.call('currency.add', { currency: petals, viewer: robin, amount: 3 });
    const renamed = { ...old, login: 'newname', displayName: 'NewName' };
    await run(harness, 'currency:give', null, { user: renamed, amount: 2 });
    expect(await balance(harness, petals, old)).toBe(5);
    const top = await harness.call('currency.top', { currency: petals, limit: 1 });
    expect(top).toMatchObject({ entries: [{ user: { login: 'newname' }, amount: 5 }] });
    await harness.stop();
  });
});

describe('!top', () => {
  it('returns the top five as list items', async () => {
    const harness = await begin();
    const petals = await createCurrency(harness, 'Petals', PETALS);
    for (let i = 1; i <= 6; i++) {
      await harness.call('currency.add', {
        currency: petals,
        viewer: { ...robin, id: `t${String(i)}`, displayName: `V${String(i)}` },
        amount: i,
      });
    }
    const answer = await run(harness, 'currency:top', null, {});
    expect(answer).toMatchObject({
      outcome: 'done',
      reply: 'list',
      values: { currency: 'Petals' },
    });
    expect(answer.lists?.list).toEqual({
      reply: 'place',
      items: [6, 5, 4, 3, 2].map((amount, index) => ({
        rank: index + 1,
        viewer: `V${String(amount)}`,
        amount,
        unit: 'petals',
      })),
    });
    await harness.stop();
  });

  it('says nobody has any yet', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Petals', PETALS);
    await expect(run(harness, 'currency:top', null, {})).resolves.toEqual({
      outcome: 'done',
      reply: 'empty',
      values: { currency: 'Petals', unit: 'petals' },
    });
    await harness.stop();
  });
});

describe('registration', () => {
  it('registers three commands and two types', async () => {
    const harness = await begin();
    for (const key of ['currency:points', 'currency:top', 'currency:give']) {
      expect(harness.provider('commands.pluginCommand', key)).toBeDefined();
    }
    for (const key of ['currency:currency', 'currency:amount']) {
      expect(harness.provider('commands.argumentType', key)).toBeDefined();
    }
    const points = harness.provider('commands.pluginCommand', 'currency:points')?.info;
    expect(points?.entries.map((entry) => entry.sub)).toEqual([null, 'add', 'remove', 'set']);
    // The usage line viewers see: `!points [currency] [@user]`.
    expect(points?.entries[0]?.args.map((arg) => arg.name)).toEqual(['currency', 'user']);
    await harness.stop();
  });

  it('reply texts are all declared', async () => {
    const { REPLIES_USED } = await import('../src/chat-commands.ts');
    const harness = await begin();
    for (const [key, entries] of Object.entries(REPLIES_USED)) {
      const info = harness.provider('commands.pluginCommand', key)?.info;
      for (const [sub, replies] of Object.entries(entries)) {
        const entry = info?.entries.find((candidate) => (candidate.sub ?? '') === sub);
        for (const reply of replies)
          expect(entry?.replies, `${key} ${sub} ${reply}`).toHaveProperty(reply);
      }
    }
    await harness.stop();
  });
});

describe('deferred fixes', () => {
  it('removing from nothing says so', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Petals', PETALS);
    await expect(
      run(harness, 'currency:points', 'remove', { user: kim, amount: 5 }, robin, 'broadcaster'),
    ).resolves.toEqual({
      outcome: 'refused',
      reply: 'nothing',
      values: { currency: 'Petals', unit: 'petals', viewer: 'Kim' },
    });
    await harness.stop();
  });

  it('an archived currency answers with the Currency problem text', async () => {
    const harness = await begin();
    await createCurrency(harness, 'Main');
    const seeds = await createCurrency(harness, 'Seeds');
    await harness.call('currency.archive', { id: seeds });
    await expect(run(harness, 'currency:points', null, { currency: 'seeds' })).resolves.toEqual({
      outcome: 'refused',
      problem: { type: 'currency:currency', key: 'archived' },
      values: { word: 'seeds', currency: 'Seeds' },
    });
    await harness.stop();
  });

  it('amount and currency problems read like the built-ins', async () => {
    const harness = await begin();
    const info = (key: string) => harness.provider('commands.argumentType', key)?.info;
    expect(info('currency:amount')?.problems).toMatchObject({
      notAnAmount: { label: 'Not a number', template: '"{word}" isn\'t a number.' },
      tooLarge: { label: 'Too large', template: '"{word}" is more than {max}.' },
    });
    expect(info('currency:currency')?.problems).toMatchObject({
      unknown: { label: 'Not found', template: 'There\'s no currency "{word}".' },
    });
    await expect(parse(harness, 'currency:amount', '99999999999999999999')).resolves.toMatchObject({
      ok: false,
      problem: 'tooLarge',
      values: { max: '9,007,199,254,740,991' },
    });
    await harness.stop();
  });

  it('typo answers match across subcommands', async () => {
    const harness = await begin();
    const info = (key: string) => harness.provider('commands.argumentType', key)?.info;
    // The same texts as the built-in number type that add and set use.
    expect(info('currency:amount')?.problems).toMatchObject({
      notAnAmount: { label: 'Not a number', template: '"{word}" isn\'t a number.' },
      notWhole: { label: 'Not a whole number', template: '"{word}" isn\'t a whole number.' },
      tooSmall: { label: 'Too small', template: '"{word}" is less than {min}.' },
    });
    await expect(parse(harness, 'currency:amount', 'abc')).resolves.toEqual({
      ok: false,
      problem: 'notAnAmount',
    });
    await expect(parse(harness, 'currency:amount', '1.5')).resolves.toEqual({
      ok: false,
      problem: 'notWhole',
    });
    await expect(parse(harness, 'currency:amount', '0')).resolves.toEqual({
      ok: false,
      problem: 'tooSmall',
      values: { min: 1 },
    });
    await harness.stop();
  });
});
