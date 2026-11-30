/**
 * Commands and argument types other plugins ship through the provider slots.
 */
import { describe, expect, it, vi } from 'vitest';
import type { PluginCommandInfo, RunResult } from '../src/model.ts';
import {
  commandEvents,
  message,
  panel,
  recordingLogger,
  robin,
  say,
  start,
  world,
  type Harness,
} from './helpers.ts';

const POINTS: PluginCommandInfo = {
  label: 'Points',
  name: 'points',
  aliases: ['pts'],
  entries: [
    {
      sub: null,
      args: [],
      role: 'everyone',
      limits: {
        cooldownSeconds: 0,
        viewerCooldownSeconds: 0,
        perShow: 0,
        perViewerPerShow: 0,
        countAcross: 'all',
      },
      replies: {
        balance: { label: 'Balance', template: 'You have {points} points.', values: ['points'] },
      },
    },
    {
      sub: 'add',
      args: [
        { name: 'user', type: 'viewer', required: true },
        { name: 'amount', type: 'number', required: true },
      ],
      role: 'mod',
      limits: {
        cooldownSeconds: 0,
        viewerCooldownSeconds: 0,
        perShow: 1,
        perViewerPerShow: 0,
        countAcross: 'all',
      },
      replies: {
        added: {
          label: 'Added',
          template: 'Gave {amount} to {target}.',
          values: ['amount', 'target'],
        },
        notEnough: { label: 'Not enough', template: 'Not enough.', values: [] },
      },
    },
  ],
};

type Run = (input: {
  sub: string | null;
  args: Record<string, unknown>;
}) => RunResult | Promise<RunResult>;

const providePoints = (harness: Harness, run: Run, info: PluginCommandInfo = POINTS) =>
  harness.addProvider('commands.pluginCommand', 'currency:points', {
    info,
    methods: { run: async (input) => await run(input) },
  });

const mod = { badges: { moderator: true } } as const;

describe('plugin commands', () => {
  it('runs a plugin command and replies with its reply text', async () => {
    const w = world();
    const harness = await start(w);
    const run = vi.fn<Run>(({ args }) => ({
      outcome: 'done',
      reply: 'added',
      values: { amount: args.amount, target: 'Robin' },
    }));
    providePoints(harness, run);
    await harness.idle();
    await say(harness, '!points add @robin 5', mod);
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'add', args: { user: robin, amount: 5 } }),
    );
    expect(w.replies.at(-1)?.text).toBe('Gave 5 to Robin.');
    await expect(
      panel(harness, 'commands.updatePlugin', {
        key: 'currency:points',
        overrides: { entries: { add: { replies: { added: '+{amount} for {target}' } } } },
      }),
    ).resolves.toMatchObject({ ok: true });
    await say(harness, '!pts add robin 7', { badges: { broadcaster: true } });
    expect(w.replies.at(-1)?.text).toBe('+7 for Robin');
    await harness.stop();
  });

  it('answers a missing argument with the subcommand usage', async () => {
    const w = world();
    const harness = await start(w);
    providePoints(harness, () => ({ outcome: 'done' }));
    await harness.idle();
    await say(harness, '!points add @robin', mod);
    expect(w.replies.at(-1)?.text).toBe('Missing <amount>. Usage: !points add @user <amount>');
    await harness.stop();
  });

  it('emits the event only after done', async () => {
    const w = world();
    const harness = await start(w);
    let outcome: RunResult['outcome'] = 'refused';
    providePoints(harness, () => ({
      outcome,
      reply: outcome === 'done' ? 'added' : 'notEnough',
      values: { amount: 1, target: 'x' },
    }));
    await harness.idle();
    await say(harness, '!points add @robin 5', mod);
    expect(w.replies.at(-1)?.text).toBe('Not enough.');
    expect(commandEvents(harness)).toEqual([]);
    outcome = 'done';
    await say(harness, '!points add @robin 5', mod);
    expect(commandEvents(harness)).toEqual([
      expect.objectContaining({
        commandId: 'currency:points add',
        args: { user: robin, amount: 5 },
      }),
    ]);
    await harness.stop();
  });

  it('counts caps only after done', async () => {
    const w = world();
    const harness = await start(w);
    let outcome: RunResult['outcome'] = 'refused';
    const run = vi.fn<Run>(() => ({ outcome }));
    providePoints(harness, run, {
      ...POINTS,
      entries: POINTS.entries.map((entry) => ({ ...entry, role: 'everyone' as const })),
    });
    await harness.idle();
    await say(harness, '!points add @robin 5');
    outcome = 'done';
    await say(harness, '!points add @robin 5');
    await say(harness, '!points add @robin 5');
    expect(run).toHaveBeenCalledTimes(2);
    await harness.stop();
  });

  it('counts nothing when run fails', async () => {
    const w = world();
    const harness = await start(w);
    const run = vi.fn<Run>(() => {
      throw new Error('broken');
    });
    providePoints(harness, run, {
      ...POINTS,
      entries: POINTS.entries.map((entry) => ({ ...entry, role: 'everyone' as const })),
    });
    await harness.idle();
    await say(harness, '!points add @robin 5');
    await say(harness, '!points add @robin 5');
    expect(run).toHaveBeenCalledTimes(2);
    expect(w.replies).toEqual([]);
    expect(commandEvents(harness)).toEqual([]);
    await harness.stop();
  });

  it('drops a use when the plugin command is gone', async () => {
    const w = world();
    const harness = await start(w);
    const run = vi.fn<Run>(() => ({ outcome: 'done', reply: 'balance', values: { points: 3 } }));
    const provided = providePoints(harness, run);
    await harness.idle();
    await say(harness, '!points');
    expect(w.replies.at(-1)?.text).toBe('You have 3 points.');
    provided.dispose();
    await harness.idle();
    await say(harness, '!points');
    expect(run).toHaveBeenCalledTimes(1);
    const list = (await panel(harness, 'commands.commands', undefined)) as {
      key: string;
      running: boolean;
      name: string;
    }[];
    expect(list.find((c) => c.key === 'currency:points')).toMatchObject({
      running: false,
      name: 'points',
    });
    await harness.stop();
  });

  it('a plugin command colliding with an own name stays unmatched', async () => {
    const w = world();
    const harness = await start(w);
    await panel(harness, 'commands.create', {
      name: 'points',
      response: { kind: 'text', template: 'own' },
    });
    const run = vi.fn<Run>(() => ({ outcome: 'done' }));
    providePoints(harness, run);
    await harness.idle();
    await say(harness, '!points');
    expect(w.replies.at(-1)?.text).toBe('own');
    expect(run).not.toHaveBeenCalled();
    const list = (await panel(harness, 'commands.commands', undefined)) as {
      key: string;
      conflict: string | null;
    }[];
    expect(list.find((c) => c.key === 'currency:points')?.conflict).toBe(
      '!points is taken by !points',
    );
    await expect(
      panel(harness, 'commands.updatePlugin', {
        key: 'currency:points',
        overrides: { name: 'coins' },
      }),
    ).resolves.toMatchObject({ ok: true });
    await say(harness, '!coins');
    expect(run).toHaveBeenCalledTimes(1);
    await harness.stop();
  });

  it('saves the command that keeps a name', async () => {
    const w = world();
    const harness = await start(w);
    const created = (await panel(harness, 'commands.create', {
      name: 'points',
      response: { kind: 'text', template: 'own' },
    })) as { id: string };
    providePoints(harness, () => ({ outcome: 'done' }));
    await harness.idle();
    await expect(
      panel(harness, 'commands.update', {
        id: created.id,
        name: 'points',
        response: { kind: 'text', template: 'changed' },
      }),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      panel(harness, 'commands.updatePlugin', {
        key: 'currency:points',
        overrides: { entries: { '': { role: 'vip' } } },
      }),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      panel(harness, 'commands.update', {
        id: created.id,
        name: 'points',
        aliases: ['pts'],
        response: { kind: 'text', template: 'changed' },
      }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'command-name-taken', name: 'pts' } });
    await harness.stop();
  });

  it('turns plugin commands off and lists their entries for flows', async () => {
    const w = world();
    const harness = await start(w);
    const run = vi.fn<Run>(() => ({ outcome: 'done' }));
    providePoints(harness, run);
    await harness.idle();
    expect(await panel(harness, 'commands.entryChoices', undefined)).toEqual(
      expect.arrayContaining([
        { value: 'currency:points', label: '!points' },
        { value: 'currency:points add', label: '!points add' },
      ]),
    );
    const types = (await panel(harness, 'commands.argTypes', undefined)) as Record<string, unknown>;
    expect(types['currency:points add']).toEqual({
      user: { label: 'user', optional: false, type: { kind: 'viewer' } },
      amount: { label: 'amount', optional: false, type: { kind: 'number', integer: false } },
    });
    await panel(harness, 'commands.setEnabled', { command: 'currency:points', enabled: false });
    await say(harness, '!points');
    expect(run).not.toHaveBeenCalled();
    await harness.stop();
  });

  it('saving overrides without enabled keeps a command off', async () => {
    const w = world();
    const harness = await start(w);
    const run = vi.fn<Run>(async () => await Promise.resolve({ outcome: 'done' as const }));
    providePoints(harness, run);
    await harness.idle();
    await panel(harness, 'commands.setEnabled', { command: 'currency:points', enabled: false });
    await panel(harness, 'commands.updatePlugin', {
      key: 'currency:points',
      overrides: { name: 'coins', entries: {} },
    });
    await say(harness, '!coins');
    expect(run).not.toHaveBeenCalled();
    await harness.stop();
  });
});

describe('running side by side', () => {
  it("a slow plugin command doesn't hold up another command", async () => {
    const w = world();
    const harness = await start(w);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    providePoints(harness, async () => {
      await gate;
      return { outcome: 'done', reply: 'balance', values: { points: 3 } };
    });
    await panel(harness, 'commands.create', {
      name: 'ping',
      response: { kind: 'text', template: 'Pong!' },
    });
    await harness.idle();
    harness.emit('chat.message', message('!points'));
    harness.emit('chat.message', message('!ping', { user: { id: 'u2' } }));
    await vi.waitFor(() => {
      expect(w.replies.map((reply) => reply.text)).toEqual(['Pong!']);
    });
    release();
    await harness.idle();
    expect(w.replies.map((reply) => reply.text)).toEqual(['Pong!', 'You have 3 points.']);
    await harness.stop();
  });

  it('two uses of one command never overlap', async () => {
    const w = world();
    const harness = await start(w);
    let running = 0;
    let most = 0;
    providePoints(harness, async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return { outcome: 'done', reply: 'balance', values: { points: 1 } };
    });
    await harness.idle();
    harness.emit('chat.message', message('!points'));
    harness.emit('chat.message', message('!points', { user: { id: 'u2' } }));
    await harness.idle();
    expect(w.replies).toHaveLength(2);
    expect(most).toBe(1);
    await harness.stop();
  });
});

describe('plugin argument types', () => {
  it('uses a plugin argument type', async () => {
    const w = world();
    const harness = await start(w, { settings: { usageCommandSeconds: 0 } });
    harness.addProvider('commands.argumentType', 'currency:amount', {
      info: {
        label: 'Amount',
        placeholder: '<amount>',
        valueType: { kind: 'number', integer: true },
        problems: {
          tooMuch: {
            label: 'More than you have',
            template: 'you only have {balance} points',
            values: ['word', 'balance'],
          },
        },
      },
      methods: {
        parse: ({ text }) =>
          Promise.resolve(
            text === 'all'
              ? { ok: true as const, value: 40 }
              : text === 'weird'
                ? { ok: false as const, problem: 'undeclared' }
                : { ok: false as const, problem: 'tooMuch', values: { balance: 40 } },
          ),
      },
    });
    await harness.idle();
    expect(await panel(harness, 'commands.argumentTypes', undefined)).toContainEqual({
      id: 'currency:amount',
      label: 'Amount',
      placeholder: '<amount>',
    });
    const id = (
      (await panel(harness, 'commands.create', {
        name: 'bet',
        args: [{ name: 'amount', type: 'currency:amount', required: true }],
        response: { kind: 'text', template: 'Bet {command.args.amount}' },
      })) as { id: string }
    ).id;
    await say(harness, '!bet all');
    expect(w.replies.at(-1)?.text).toBe('Bet 40');
    await say(harness, '!bet 99', { user: { id: 'u2' } });
    expect(w.replies.at(-1)?.text).toBe('you only have 40 points Usage: !bet <amount>');
    await say(harness, '!bet weird', { user: { id: 'u3' } });
    expect(w.replies.at(-1)?.text).toBe('I can\'t read "weird" right now. Usage: !bet <amount>');
    const types = (await panel(harness, 'commands.argTypes', undefined)) as Record<string, unknown>;
    expect(types[id]).toEqual({
      amount: { label: 'amount', optional: false, type: { kind: 'number', integer: true } },
    });
    await harness.stop();
  });
});

const TOP: PluginCommandInfo = {
  label: 'Top list',
  name: 'top',
  aliases: [],
  entries: [
    {
      sub: null,
      args: [{ name: 'amount', type: 'word', required: false }],
      role: 'everyone',
      limits: {
        cooldownSeconds: 0,
        viewerCooldownSeconds: 0,
        perShow: 0,
        perViewerPerShow: 0,
        countAcross: 'all',
      },
      replies: {
        list: { label: 'Top list', template: 'Top: {list}', values: ['list'] },
        place: {
          label: 'One place',
          template: '{rank}. {viewer}',
          values: ['rank', 'viewer'],
          item: true,
        },
        moved: { label: 'Moved', template: 'Moved {command.args.amount}.', values: [] },
      },
    },
  ],
};

const provideTop = (harness: Harness, run: Run) =>
  harness.addProvider('commands.pluginCommand', 'currency:top', {
    info: TOP,
    methods: { run: async (input) => await run(input) },
  });

const places = {
  list: {
    reply: 'place',
    items: [
      { rank: 1, viewer: 'Robin' },
      { rank: 2, viewer: 'Kim' },
    ],
  },
};

describe('resolved arguments and list items', () => {
  it('resolved args replace parsed ones in the event', async () => {
    const w = world();
    const harness = await start(w);
    provideTop(harness, () => ({
      outcome: 'done',
      reply: 'moved',
      args: { amount: 120, nope: 1 },
    }));
    await harness.idle();
    await say(harness, '!top all');
    expect(w.replies.at(-1)?.text).toBe('Moved 120.');
    expect(commandEvents(harness)).toEqual([expect.objectContaining({ args: { amount: 120 } })]);
    await harness.stop();
  });

  it('renders a list with the item text', async () => {
    const w = world();
    const harness = await start(w);
    provideTop(harness, () => ({ outcome: 'done', reply: 'list', lists: places }));
    await harness.idle();
    await say(harness, '!top');
    expect(w.replies.at(-1)?.text).toBe('Top: 1. Robin, 2. Kim');
    await harness.stop();
  });

  it("uses the user's item text", async () => {
    const w = world();
    const harness = await start(w);
    provideTop(harness, () => ({ outcome: 'done', reply: 'list', lists: places }));
    await harness.idle();
    await panel(harness, 'commands.updatePlugin', {
      key: 'currency:top',
      overrides: { entries: { '': { replies: { place: '#{rank} {viewer}' } } } },
    });
    await say(harness, '!top');
    expect(w.replies.at(-1)?.text).toBe('Top: #1 Robin, #2 Kim');
    await harness.stop();
  });

  it('an undeclared list reply leaves the value empty', async () => {
    const w = world();
    const harness = await start(w);
    provideTop(harness, () => ({
      outcome: 'done',
      reply: 'list',
      lists: { list: { reply: 'moved', items: [{ rank: 1 }] } },
    }));
    await harness.idle();
    await say(harness, '!top');
    expect(w.replies.at(-1)?.text).toBe('Top:');
    await harness.stop();
  });

  it('an item text is never sent as the reply', async () => {
    const w = world();
    const harness = await start(w);
    provideTop(harness, () => ({
      outcome: 'done',
      reply: 'place',
      values: { rank: 1, viewer: 'x' },
    }));
    await harness.idle();
    await say(harness, '!top');
    expect(w.replies).toEqual([]);
    expect(commandEvents(harness)).toHaveLength(1);
    await harness.stop();
  });
});

describe('problem replies', () => {
  const provideCurrencyType = (harness: Harness) =>
    harness.addProvider('commands.argumentType', 'currency:currency', {
      info: {
        label: 'Currency',
        placeholder: '<currency>',
        valueType: { kind: 'text' },
        problems: {
          archived: {
            label: 'Archived',
            template: '{currency} is archived.',
            values: ['currency'],
          },
        },
      },
      methods: { parse: () => Promise.resolve({ ok: true as const, value: 'x' }) },
    });

  it('a plugin command can answer with a problem text', async () => {
    const w = world();
    const harness = await start(w);
    provideCurrencyType(harness);
    providePoints(harness, () => ({
      outcome: 'refused',
      problem: { type: 'currency:currency', key: 'archived' },
      values: { currency: 'Petals' },
    }));
    await harness.idle();
    await panel(harness, 'commands.setProblemTexts', {
      type: 'currency:currency',
      texts: { archived: 'Archived: {currency}' },
    });
    await say(harness, '!points');
    expect(w.replies.at(-1)?.text).toBe('Archived: Petals');
    await harness.stop();
  });

  it('an unknown problem sends nothing', async () => {
    const w = world();
    const harness = await start(w);
    providePoints(harness, () => ({
      outcome: 'refused',
      problem: { type: 'currency:currency', key: 'nope' },
      values: {},
    }));
    await harness.idle();
    await say(harness, '!points');
    expect(w.replies).toEqual([]);
    await harness.stop();
  });
});

describe('removing a stopped plugin command', () => {
  const listed = async (harness: Harness) =>
    (await panel(harness, 'commands.commands', undefined)) as {
      key: string;
      name: string;
      pluginId: string | null;
      running: boolean;
      overrides: { name?: string } | null;
    }[];
  const done = () => ({ outcome: 'done', reply: 'balance', values: { points: 3 } }) as RunResult;

  it('removing a stopped plugin command frees its names', async () => {
    const harness = await start(world());
    const provided = providePoints(harness, done);
    await harness.idle();
    provided.dispose();
    await harness.idle();
    await expect(
      panel(harness, 'commands.create', { name: 'pts', response: { kind: 'text', template: 'x' } }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'command-name-taken' } });
    await expect(
      panel(harness, 'commands.removePlugin', { key: 'currency:points' }),
    ).resolves.toEqual({ ok: true });
    expect((await listed(harness)).find((c) => c.key === 'currency:points')).toBeUndefined();
    await expect(
      panel(harness, 'commands.create', { name: 'pts', response: { kind: 'text', template: 'x' } }),
    ).resolves.toMatchObject({ ok: true });
    await harness.stop();
  });

  it('a removed command returns with its defaults when its plugin runs again', async () => {
    const harness = await start(world());
    const provided = providePoints(harness, done);
    await harness.idle();
    await panel(harness, 'commands.updatePlugin', {
      key: 'currency:points',
      overrides: { name: 'coins', entries: {} },
    });
    provided.dispose();
    await harness.idle();
    await panel(harness, 'commands.removePlugin', { key: 'currency:points' });
    providePoints(harness, done);
    await harness.idle();
    expect((await listed(harness)).find((c) => c.key === 'currency:points')).toMatchObject({
      name: 'points',
      running: true,
      overrides: { entries: {} },
    });
    expect(
      (await listed(harness)).find((c) => c.key === 'currency:points')?.overrides?.name,
    ).toBeUndefined();
    await harness.stop();
  });

  it('removePlugin refuses a running command', async () => {
    const harness = await start(world());
    providePoints(harness, done);
    await harness.idle();
    await expect(
      panel(harness, 'commands.removePlugin', { key: 'currency:points' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'command-running', command: 'points' } });
    await harness.stop();
  });

  it('removePlugin of an unknown key is command-not-found', async () => {
    const harness = await start(world());
    await expect(panel(harness, 'commands.removePlugin', { key: 'nope:x' })).resolves.toMatchObject(
      { ok: false, error: { code: 'command-not-found' } },
    );
    await harness.stop();
  });

  it('a stopped command keeps the group of the plugin that registered it', async () => {
    const harness = await start(world());
    const provided = providePoints(harness, done);
    await harness.idle();
    const pluginId = (await listed(harness)).find((c) => c.key === 'currency:points')?.pluginId;
    // The harness registers providers as its caller plugin, not as "currency".
    expect(pluginId).not.toBe('currency');
    provided.dispose();
    await harness.idle();
    expect((await listed(harness)).find((c) => c.key === 'currency:points')).toMatchObject({
      running: false,
      pluginId,
    });
    await harness.stop();
  });
});

describe('edits and shows while uses wait', () => {
  const gated = () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      gate,
      release: () => {
        release();
      },
    };
  };

  it("a rename while uses wait keeps one command's uses in one lane", async () => {
    const w = world();
    const harness = await start(w);
    const { gate, release } = gated();
    const run = vi.fn<Run>(async () => {
      if (run.mock.calls.length === 1) await gate;
      return { outcome: 'done', reply: 'balance', values: { points: 1 } };
    });
    providePoints(harness, run);
    await harness.idle();
    harness.emit('chat.message', message('!points'));
    harness.emit('chat.message', message('!points', { user: { id: 'u2' } }));
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledTimes(1);
    });
    await panel(harness, 'commands.updatePlugin', {
      key: 'currency:points',
      overrides: { name: 'coins', entries: {} },
    });
    await panel(harness, 'commands.create', {
      name: 'points',
      response: { kind: 'text', template: 'Own points' },
    });
    harness.emit('chat.message', message('!points', { user: { id: 'u3' } }));
    // The new !points has its own lane: it answers while the old one's uses wait.
    await vi.waitFor(() => {
      expect(w.replies.map((reply) => reply.text)).toEqual(['Own points']);
    });
    release();
    await harness.idle();
    expect(run).toHaveBeenCalledTimes(2);
    expect(w.replies.map((reply) => reply.text)).toEqual([
      'Own points',
      'You have 1 points.',
      'You have 1 points.',
    ]);
    await harness.stop();
  });

  it("a use started in the previous show isn't counted", async () => {
    const w = world();
    const harness = await start(w);
    const { gate, release } = gated();
    const run = vi.fn<Run>(async () => {
      await gate;
      return { outcome: 'done', reply: 'balance', values: { points: 1 } };
    });
    providePoints(harness, run);
    await panel(harness, 'commands.create', {
      name: 'ping',
      response: { kind: 'text', template: 'Pong!' },
    });
    await harness.idle();
    harness.emit('chat.message', message('!points'));
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledTimes(1);
    });
    w.show = { id: 'show2', startedAt: 1, live: ['twitch:madeup'] };
    // Another use notices the new show and forgets the old one's uses.
    harness.emit('chat.message', message('!ping', { user: { id: 'u2' } }));
    await vi.waitFor(() => {
      expect(w.replies.map((reply) => reply.text)).toEqual(['Pong!']);
    });
    release();
    await harness.idle();
    expect(w.replies.map((reply) => reply.text)).toEqual(['Pong!', 'You have 1 points.']);
    const shows = harness.storage.sqlite
      .prepare('SELECT DISTINCT show FROM commands_uses')
      .all() as { show: string }[];
    expect(shows.map((row) => row.show)).toEqual(['show2']);
    await harness.stop();
  });

  it('a provider disposed during a finished run still replies, counts and logs a warning', async () => {
    const w = world();
    const logger = recordingLogger();
    const harness = await start(w, { logger });
    const { gate, release } = gated();
    const run = vi.fn<Run>(async () => {
      await gate;
      return { outcome: 'done', reply: 'balance', values: { points: 1 } };
    });
    const provided = providePoints(harness, run);
    await harness.idle();
    harness.emit('chat.message', message('!points'));
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledTimes(1);
    });
    provided.dispose();
    release();
    await harness.idle();
    // The plugin did its work (points moved): the viewer is told, flows see it, it counts.
    expect(w.replies).toHaveLength(1);
    expect(commandEvents(harness)).toHaveLength(1);
    // One row for the viewer, one for the total.
    expect(harness.storage.sqlite.prepare('SELECT * FROM commands_uses').all()).toHaveLength(2);
    expect(logger.lines.some((line) => line.startsWith('warn A plugin command stopped'))).toBe(
      true,
    );
    await harness.stop();
  });

  it('more than 8 waiting uses of one command queue in order', async () => {
    const w = world();
    const harness = await start(w);
    const { gate, release } = gated();
    const seen: string[] = [];
    harness.addProvider('commands.pluginCommand', 'currency:points', {
      info: POINTS,
      methods: {
        run: async (input) => {
          seen.push(input.user.id);
          if (seen.length === 1) await gate;
          return { outcome: 'done' as const, reply: 'balance', values: { points: seen.length } };
        },
      },
    });
    await harness.idle();
    const ids = Array.from({ length: 12 }, (_, at) => `v${String(at)}`);
    for (const id of ids) harness.emit('chat.message', message('!points', { user: { id } }));
    await vi.waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    release();
    await harness.idle();
    expect(seen).toEqual(ids);
    expect(w.replies).toHaveLength(12);
    await harness.stop();
  });
});
