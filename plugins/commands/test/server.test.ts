/**
 * Own commands end to end: matching, the gate, usage replies, caps per show, text replies,
 * the flow event and the write RPCs.
 */
import { describe, expect, it } from 'vitest';
import {
  DEATHS_ID,
  commandEvents,
  message,
  modUser,
  panel,
  robin,
  say,
  start,
  world,
  type Harness,
} from './helpers.ts';

const textCommand = (name: string, template: string, more: Record<string, unknown> = {}) => ({
  name,
  response: { kind: 'text', template },
  ...more,
});

async function create(harness: Harness, input: Record<string, unknown>): Promise<string> {
  const result = (await panel(harness, 'commands.create', input)) as { ok: boolean; id: string };
  expect(result.ok).toBe(true);
  return result.id;
}

describe('own commands', () => {
  it('replies with the rendered text', async () => {
    const w = world();
    const harness = await start(w);
    await create(harness, textCommand('discord', 'Join us, {user.displayName}!'));
    const sent = await say(harness, '!Discord');
    expect(w.replies).toEqual([{ to: sent.id, text: 'Join us, Ann!' }]);
    expect(w.renders.at(-1)).toMatchObject({
      template: 'Join us, {user.displayName}!',
      values: {
        user: { id: 'u1', displayName: 'Ann', platform: 'twitch', connection: 'twitch:madeup' },
        command: { name: 'discord', args: {}, id: sent.id },
      },
      types: { user: { kind: 'viewer' } },
    });
    await harness.stop();
  });

  it('stores variables by id and shows them by name', async () => {
    const w = world();
    const harness = await start(w);
    const id = await create(harness, textCommand('deaths', 'Deaths so far: {vars.deaths}'));
    await say(harness, '!deaths');
    expect(w.renders.at(-1)?.template).toBe(`Deaths so far: {vars.#${DEATHS_ID}}`);
    expect(w.replies.at(-1)?.text).toBe('Deaths so far: 4');
    const list = (await panel(harness, 'commands.commands', undefined)) as {
      key: string;
      own: { response: { template: string } } | null;
    }[];
    expect(list.find((c) => c.key === id)?.own?.response.template).toBe(
      'Deaths so far: {vars.deaths}',
    );
    await harness.stop();
  });

  it('reports variable uses', async () => {
    const w = world();
    const harness = await start(w);
    expect(w.reported.at(-1)).toEqual({});
    const id = await create(harness, textCommand('deaths', 'Deaths: {vars.deaths}'));
    expect(w.reported.at(-1)).toEqual({ [DEATHS_ID]: ['!deaths'] });
    await panel(harness, 'commands.remove', { id });
    expect(w.reported.at(-1)).toEqual({});
    await harness.stop();
  });

  it('answers bad arguments with a usage reply', async () => {
    const w = world();
    const harness = await start(w, { settings: { usageCommandSeconds: 0 } });
    await create(
      harness,
      textCommand('so', 'Go follow {command.args.user.displayName}!', {
        args: [{ name: 'user', type: 'viewer', required: true }],
      }),
    );
    await say(harness, '!so');
    expect(w.replies.at(-1)?.text).toBe('Missing <user>. Usage: !so @user');
    await say(harness, '!so @typo', { user: { id: 'u2' } });
    expect(w.replies.at(-1)?.text).toBe("I can't find @typo on Twitch. Usage: !so @user");
    await say(harness, '!so "robin', { user: { id: 'u3' } });
    expect(w.replies.at(-1)?.text).toBe('Missing closing ". Usage: !so @user');
    await say(harness, '!so @robin', { user: { id: 'u4' } });
    expect(w.replies.at(-1)?.text).toBe('Go follow Robin!');
    expect(commandEvents(harness)).toHaveLength(1);
    await harness.stop();
  });

  it('uses an overridden usage reply', async () => {
    const w = world();
    const harness = await start(w);
    await create(
      harness,
      textCommand('so', 'x', {
        args: [{ name: 'user', type: 'viewer', required: true }],
        usage: 'Oops: {usage}',
      }),
    );
    await say(harness, '!so');
    expect(w.replies.at(-1)?.text).toBe('Oops: !so @user');
    await harness.stop();
  });

  it('throttles usage replies per viewer and per command', async () => {
    const w = world();
    const harness = await start(w);
    await create(
      harness,
      textCommand('so', 'Go follow {command.args.user.displayName}!', {
        args: [{ name: 'user', type: 'viewer', required: true }],
        limits: { cooldownSeconds: 600 },
      }),
    );
    await say(harness, '!so', { user: { id: 'u1' } });
    await say(harness, '!so', { user: { id: 'u2' } });
    await say(harness, '!so', { user: { id: 'u1' } });
    expect(w.replies).toHaveLength(1);
    await say(harness, '!so @robin', { user: { id: 'u2' } });
    expect(w.replies.at(-1)?.text).toBe('Go follow Robin!');
    await harness.stop();
  });

  it('stays silent when off, not allowed, or limited', async () => {
    const w = world();
    const harness = await start(w);
    const off = await create(harness, textCommand('off', 'x', { enabled: false }));
    await create(harness, textCommand('vips', 'x', { role: 'vip' }));
    await create(harness, textCommand('slow', 'slow', { limits: { cooldownSeconds: 60 } }));
    await create(harness, textCommand('mine', 'mine', { limits: { viewerCooldownSeconds: 60 } }));
    await say(harness, '!off');
    await say(harness, '!vips', { badges: { subscriber: true } });
    expect(w.replies).toEqual([]);
    await say(harness, '!slow');
    await say(harness, '!slow', { user: { id: 'u2' } });
    await say(harness, '!mine');
    await say(harness, '!mine');
    await say(harness, '!mine', { user: { id: 'u2' } });
    expect(w.replies.map((r) => r.text)).toEqual(['slow', 'mine', 'mine']);
    expect(commandEvents(harness)).toHaveLength(3);
    await panel(harness, 'commands.setEnabled', { command: off, enabled: true });
    await say(harness, '!off');
    expect(w.replies.at(-1)?.text).toBe('x');
    await harness.stop();
  });

  it('lets owner and mods skip limits but not roles', async () => {
    const w = world();
    const harness = await start(w);
    await create(
      harness,
      textCommand('slow', 'slow', { role: 'broadcaster', limits: { cooldownSeconds: 60 } }),
    );
    await say(harness, '!slow', { badges: { moderator: true } });
    expect(w.replies).toEqual([]);
    await say(harness, '!slow', { badges: { broadcaster: true } });
    await say(harness, '!slow', { badges: { broadcaster: true } });
    expect(w.replies).toHaveLength(2);
    await harness.stop();
  });

  it('emits commands.command for flows and text', async () => {
    const w = world();
    const harness = await start(w);
    const squeak = await create(harness, {
      name: 'squeak',
      response: { kind: 'flows' },
      args: [{ name: 'count', type: 'number', required: false, default: '1' }],
    });
    const so = await create(
      harness,
      textCommand('so', 'hi', { args: [{ name: 'user', type: 'viewer', required: true }] }),
    );
    const sent = await say(harness, '!squeak');
    await say(harness, '!so robin');
    expect(w.replies.map((r) => r.text)).toEqual(['hi']);
    expect(commandEvents(harness)).toEqual([
      {
        commandId: squeak,
        name: 'squeak',
        args: { count: 1 },
        id: sent.id,
        source: sent.source,
        user: sent.user,
        text: '!squeak',
      },
      expect.objectContaining({ commandId: so, args: { user: robin } }),
    ]);
    await harness.stop();
  });

  it('counts caps per show', async () => {
    const w = world();
    const harness = await start(w);
    await create(harness, textCommand('once', 'once', { limits: { perViewerPerShow: 1 } }));
    await create(harness, textCommand('twice', 'twice', { limits: { perShow: 2 } }));
    await say(harness, '!once');
    await say(harness, '!once');
    await say(harness, '!once', { user: { id: 'u2' } });
    await say(harness, '!twice');
    await say(harness, '!twice', { user: { id: 'u2' } });
    await say(harness, '!twice', { user: { id: 'u3' } });
    expect(w.replies.map((r) => r.text)).toEqual(['once', 'once', 'twice', 'twice']);
    w.show = { id: 'show2', startedAt: 1, live: [] };
    await say(harness, '!once');
    await say(harness, '!twice');
    expect(w.replies.map((r) => r.text).slice(4)).toEqual(['once', 'twice']);
    await harness.stop();
  });

  it('forgets the uses of earlier shows once a new one runs', async () => {
    const w = world();
    const harness = await start(w);
    await create(harness, textCommand('once', 'once', { limits: { perShow: 1 } }));
    await say(harness, '!once');
    w.show = { id: 'show2', startedAt: 1, live: [] };
    await say(harness, '!once');
    // Only reachable in a test: back in show1, its counts are gone.
    w.show = { id: 'show1', startedAt: 0, live: [] };
    await say(harness, '!once');
    expect(w.replies.map((r) => r.text)).toEqual(['once', 'once', 'once']);
    await harness.stop();
  });

  it('counts toward the last show without a stream', async () => {
    const w = world();
    const harness = await start(w);
    await create(harness, textCommand('once', 'once', { limits: { perViewerPerShow: 1 } }));
    await say(harness, '!once');
    w.show = 'fail';
    await say(harness, '!once');
    w.show = null;
    await say(harness, '!once');
    expect(w.replies).toHaveLength(1);
    await harness.stop();
  });

  it('ignores the invisible suffix chat clients add to repeated messages', async () => {
    const w = world();
    const harness = await start(w);
    await create(harness, textCommand('discord', 'Join'));
    await create(
      harness,
      textCommand('say', '{command.args.text}', {
        args: [{ name: 'text', type: 'rest', required: true }],
      }),
    );
    await say(harness, '!discord \u{E0000}');
    await say(harness, '!say hi there \u{E0000}');
    expect(w.replies.map((r) => r.text)).toEqual(['Join', 'hi there']);
    await harness.stop();
  });

  it('keeps echoed viewer text short in usage replies', async () => {
    const w = world();
    const harness = await start(w);
    await create(
      harness,
      textCommand('n', 'x', {
        args: [{ name: 'n', type: 'number', required: true }],
      }),
    );
    await say(harness, '!n "say something very long and rude here please"');
    expect(w.replies.at(-1)?.text).toBe(
      '"say something very long a..." isn\'t a number. Usage: !n <n>',
    );
    await harness.stop();
  });

  it('ignores the bot and messages that are not commands', async () => {
    const w = world();
    const harness = await start(w);
    await create(harness, textCommand('discord', 'Join'));
    await say(harness, '!discord', { fromBot: true });
    await say(harness, 'hey !discord');
    await say(harness, '!nope');
    expect(w.replies).toEqual([]);
    expect(commandEvents(harness)).toEqual([]);
    await harness.stop();
  });
});

describe('argument messages', () => {
  const roll = textCommand('roll', 'Rolled {command.args.sides}', {
    args: [{ name: 'sides', type: 'number', required: true }],
  });

  it('answers with an overridden problem text', async () => {
    const w = world();
    const harness = await start(w, { settings: { usageCommandSeconds: 0 } });
    await create(harness, roll);
    await expect(
      panel(harness, 'commands.setProblemTexts', {
        type: 'number',
        texts: { notANumber: 'Numbers only, {word}!', notWhole: '"{word}" isn\'t a whole number.' },
      }),
    ).resolves.toEqual({ ok: true });
    await say(harness, '!roll abc');
    expect(w.replies.at(-1)?.text).toBe('Numbers only, abc! Usage: !roll <sides>');
    const listed = (await panel(harness, 'commands.problemTexts', undefined)) as {
      type: string;
      problems: Record<string, { current: string; template: string }>;
    }[];
    const numbers = listed.find((entry) => entry.type === 'number');
    expect(numbers?.problems.notANumber?.current).toBe('Numbers only, {word}!');
    // A text equal to its default is no override.
    expect(numbers?.problems.notWhole?.current).toBe(numbers?.problems.notWhole?.template);
    await harness.stop();
  });

  it('setProblemTexts needs Edit commands', async () => {
    const w = world();
    const harness = await start(w);
    const input = { type: 'number', texts: { notANumber: 'x' } };
    await expect(panel(harness, 'commands.setProblemTexts', input, modUser)).resolves.toMatchObject(
      {
        ok: false,
        error: { code: 'not-allowed' },
      },
    );
    harness.setPermission('commands.editCommands', true);
    await expect(panel(harness, 'commands.setProblemTexts', input, modUser)).resolves.toEqual({
      ok: true,
    });
    await harness.stop();
  });

  const current = async (harness: Harness, type: string) => {
    const listed = (await panel(harness, 'commands.problemTexts', undefined)) as {
      type: string;
      problems: Record<string, { current: string; template: string }>;
    }[];
    return Object.fromEntries(
      Object.entries(listed.find((entry) => entry.type === type)?.problems ?? {}).map(
        ([key, text]) => [key, text.current === text.template ? 'default' : text.current],
      ),
    );
  };

  it('setProblemText keeps other messages of the type', async () => {
    const harness = await start(world());
    await expect(
      panel(harness, 'commands.setProblemText', {
        type: '',
        key: 'missing',
        text: 'Need {argument}',
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      panel(harness, 'commands.setProblemText', { type: '', key: 'tooManyWords', text: 'Fewer!' }),
    ).resolves.toEqual({ ok: true });
    expect(await current(harness, '')).toMatchObject({
      missing: 'Need {argument}',
      tooManyWords: 'Fewer!',
      missingQuote: 'default',
    });
    await harness.stop();
  });

  it('setProblemText with null resets one message', async () => {
    const harness = await start(world());
    await panel(harness, 'commands.setProblemText', {
      type: 'number',
      key: 'notANumber',
      text: 'A',
    });
    await panel(harness, 'commands.setProblemText', { type: 'number', key: 'tooSmall', text: 'B' });
    await panel(harness, 'commands.setProblemText', {
      type: 'number',
      key: 'notANumber',
      text: null,
    });
    expect(await current(harness, 'number')).toMatchObject({
      notANumber: 'default',
      tooSmall: 'B',
    });
    // The default text is no override either.
    await panel(harness, 'commands.setProblemText', {
      type: 'number',
      key: 'tooSmall',
      text: '"{word}" is less than {min}.',
    });
    expect(await current(harness, 'number')).toMatchObject({ tooSmall: 'default' });
    await harness.stop();
  });

  it('setProblemText refuses an undeclared key or type', async () => {
    const harness = await start(world());
    for (const input of [
      { type: 'number', key: 'constructor', text: 'x' },
      { type: 'nope', key: 'missing', text: 'x' },
    ]) {
      await expect(panel(harness, 'commands.setProblemText', input)).resolves.toMatchObject({
        ok: false,
        error: { code: 'problem-text-unknown', type: input.type, key: input.key },
      });
    }
    await harness.stop();
  });

  it('setProblemText needs Edit commands', async () => {
    const harness = await start(world());
    const input = { type: 'number', key: 'notANumber', text: 'x' };
    await expect(panel(harness, 'commands.setProblemText', input, modUser)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    await harness.stop();
  });

  it('setProblemTexts drops undeclared keys and refuses an undeclared type', async () => {
    const harness = await start(world());
    await expect(
      panel(harness, 'commands.setProblemTexts', {
        type: 'number',
        texts: { notANumber: 'Numbers!', constructor: 'x', bogus: 'y' },
      }),
    ).resolves.toEqual({ ok: true });
    const listed = (await panel(harness, 'commands.problemTexts', undefined)) as {
      type: string;
      problems: Record<string, unknown>;
    }[];
    expect(Object.keys(listed.find((entry) => entry.type === 'number')?.problems ?? {})).toEqual([
      'notANumber',
      'notWhole',
      'tooSmall',
      'tooLarge',
    ]);
    expect(await current(harness, 'number')).toMatchObject({ notANumber: 'Numbers!' });
    await expect(
      panel(harness, 'commands.setProblemTexts', { type: 'nope', texts: { a: 'b' } }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'problem-text-unknown', type: 'nope' } });
    await harness.stop();
  });

  it('problemTexts lists built-ins and plugin types with current texts', async () => {
    const w = world();
    const harness = await start(w);
    const listed = (await panel(harness, 'commands.problemTexts', undefined)) as {
      type: string;
      label: string;
      pluginId: string | null;
    }[];
    expect(listed.map((entry) => entry.type)).toEqual([
      '',
      'number',
      'choice',
      'viewer',
      'time',
      'duration',
      'commands:command',
    ]);
    expect(listed.at(-1)).toMatchObject({ label: 'Command', pluginId: 'commands' });
    await harness.stop();
  });
});

describe('writes', () => {
  it('refuses writes from mods unless allowed', async () => {
    const w = world();
    const harness = await start(w);
    await expect(
      panel(harness, 'commands.create', textCommand('a', 'x'), modUser),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    harness.setPermission('commands.editCommands', true);
    await expect(
      panel(harness, 'commands.create', textCommand('a', 'x'), modUser),
    ).resolves.toMatchObject({ ok: true });
    await harness.stop();
  });

  it('refuses taken names and aliases', async () => {
    const w = world();
    const harness = await start(w);
    const a = await create(harness, textCommand('a', 'x', { aliases: ['alpha'] }));
    await expect(
      panel(harness, 'commands.create', textCommand('Alpha', 'x')),
    ).resolves.toMatchObject({ ok: false, error: { code: 'command-name-taken', name: 'alpha' } });
    await expect(
      panel(harness, 'commands.create', textCommand('b', 'x', { aliases: ['a'] })),
    ).resolves.toMatchObject({ ok: false, error: { code: 'command-name-taken' } });
    const list = (await panel(harness, 'commands.commands', undefined)) as { key: string }[];
    const own = list.find((c) => c.key === a);
    expect(own).toBeDefined();
    // Renaming itself to its own alias is fine.
    await expect(
      panel(harness, 'commands.update', {
        id: a,
        ...textCommand('alpha', 'x', { aliases: ['a'] }),
      }),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      panel(harness, 'commands.update', { id: 'nope', ...textCommand('zz', 'x') }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'command-not-found' } });
    await harness.stop();
  });

  it('argTypes follow edits', async () => {
    const w = world();
    const harness = await start(w);
    const id = await create(harness, {
      name: 'so',
      response: { kind: 'flows' },
      args: [{ name: 'user', type: 'viewer', required: true }],
    });
    expect(await panel(harness, 'commands.argTypes', undefined)).toMatchObject({
      [id]: { user: { label: 'user', optional: false, type: { kind: 'viewer' } } },
    });
    const before = harness.events.filter((e) => e.name === 'commands.changed').length;
    await panel(harness, 'commands.update', {
      id,
      name: 'so',
      response: { kind: 'flows' },
      args: [
        { name: 'at', type: 'time', required: true },
        { name: 'mode', type: 'choice', required: false, values: ['a', 'b'] },
        { name: 'n', type: 'number', required: false, default: '1', integer: true },
        { name: 'd', type: 'duration', required: false },
      ],
    });
    expect(harness.events.filter((e) => e.name === 'commands.changed').length).toBe(before + 1);
    const types = (await panel(harness, 'commands.argTypes', undefined)) as Record<string, unknown>;
    expect(types[id]).toEqual({
      at: { label: 'at', optional: false, type: { kind: 'time' } },
      mode: { label: 'mode', optional: true, type: { kind: 'text', values: ['a', 'b'] } },
      n: { label: 'n', optional: false, type: { kind: 'number', integer: true } },
      d: { label: 'd', optional: true, type: { kind: 'number', integer: true } },
    });
    await harness.stop();
  });

  it('creates commands for flows and lists choices', async () => {
    const w = world();
    const harness = await start(w);
    const created = (await panel(harness, 'commands.createForFlows', { name: '!Squeak' })) as {
      ok: boolean;
      value: string;
    };
    expect(created.ok).toBe(true);
    const choices = (await panel(harness, 'commands.entryChoices', undefined)) as {
      value: string;
      label: string;
    }[];
    expect(choices).toContainEqual({ value: created.value, label: '!squeak' });
    expect(await panel(harness, 'commands.commandList', undefined)).toContainEqual({
      value: created.value,
      label: '!squeak',
    });
    await harness.stop();
  });

  it('runs Turn command on/off from flows', async () => {
    const w = world();
    const harness = await start(w);
    const id = await create(harness, textCommand('a', 'x'));
    await expect(
      harness.kernel.callAsCore(
        'commands.setEnabled',
        { command: id, enabled: false },
        {
          actor: { kind: 'plugin', pluginId: 'core' },
          via: { kind: 'flow', flowId: 'f1', name: 'F', runId: 'r1' },
        },
      ),
    ).resolves.toMatchObject({ ok: true });
    await say(harness, '!a');
    expect(w.replies).toEqual([]);
    await harness.stop();
  });
});

describe('name checks while templates resolve', () => {
  it("a create and a chat !commands add with the same name can't both pass", async () => {
    const w = world();
    const harness = await start(w);
    let release: () => void = () => undefined;
    w.variablesGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const created = panel(harness, 'commands.create', textCommand('hydrate', 'Drink!'));
    harness.emit(
      'chat.message',
      message('!commands add hydrate Water!', { badges: { broadcaster: true } }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    const result = (await created) as { ok: boolean };
    await harness.idle();
    const list = (await panel(harness, 'commands.commands', undefined)) as { name: string }[];
    expect(list.filter((command) => command.name === 'hydrate')).toHaveLength(1);
    const chatTaken = w.replies.some((reply) => reply.text.includes('already exists'));
    // Exactly one passed: the panel's create, or the chat's add.
    expect(result.ok).toBe(chatTaken);
    await harness.stop();
  });
});
