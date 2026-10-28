/**
 * The built-in !commands: list, add, edit and remove text commands from chat.
 */
import { describe, expect, it } from 'vitest';
import { createBuiltIn } from '../src/builtin.ts';
import { panel, say, start, world } from './helpers.ts';

const mod = { badges: { moderator: true } } as const;
const broadcaster = { badges: { broadcaster: true } } as const;
const vip = { badges: { vip: true } } as const;

describe('!commands', () => {
  it('follows Edit commands: chat moderators count as mods, nobody else does', async () => {
    const w = world();
    w.modsMayEdit = true;
    const harness = await start(w);
    const before = w.replies.length;
    await say(harness, '!commands add hydrate Drink water', vip);
    expect(w.replies).toHaveLength(before);
    await say(harness, '!commands add hydrate Drink water', mod);
    expect(w.replies.at(-1)?.text).toBe('Added !hydrate.');
    harness.setPermission('commands.editCommands', false);
    await say(harness, '!commands remove hydrate', mod);
    expect(w.replies.at(-1)?.text).toBe('Only the broadcaster can change commands.');
    await say(harness, '!commands remove hydrate', broadcaster);
    expect(w.replies.at(-1)?.text).toBe('Removed !hydrate.');
    await harness.stop();
  });

  it('lets mods change commands only when the owner allows mods to edit', async () => {
    const w = world();
    const harness = await start(w);
    await say(harness, '!commands add hydrate Drink water', mod);
    expect(w.replies.at(-1)?.text).toBe('Only the broadcaster can change commands.');
    await say(harness, '!commands add hydrate Drink water', broadcaster);
    expect(w.replies.at(-1)?.text).toBe('Added !hydrate.');
    await say(harness, '!commands edit hydrate Drink more', mod);
    expect(w.replies.at(-1)?.text).toBe('Only the broadcaster can change commands.');
    await say(harness, '!commands remove hydrate', mod);
    expect(w.replies.at(-1)?.text).toBe('Only the broadcaster can change commands.');
    harness.setPermission('commands.editCommands', true);
    await say(harness, '!commands remove hydrate', mod);
    expect(w.replies.at(-1)?.text).toBe('Removed !hydrate.');
    await harness.stop();
  });

  it('lists, adds, edits and removes text commands from chat', async () => {
    const w = world();
    w.modsMayEdit = true;
    const harness = await start(w);
    await panel(harness, 'commands.create', {
      name: 'vip',
      role: 'vip',
      response: { kind: 'flows' },
    });
    await say(harness, '!commands add !hydrate Drink water, {user.displayName}!', mod);
    expect(w.replies.at(-1)?.text).toBe('Added !hydrate.');
    await say(harness, '!hydrate');
    expect(w.replies.at(-1)?.text).toBe('Drink water, Ann!');
    await say(harness, '!commands');
    expect(w.replies.at(-1)?.text).toBe('Commands: !commands, !hydrate');
    await say(harness, '!commands edit hydrate Drink more', mod);
    expect(w.replies.at(-1)?.text).toBe('Changed !hydrate.');
    await say(harness, '!hydrate', { user: { id: 'u5' } });
    expect(w.replies.at(-1)?.text).toBe('Drink more');
    await say(harness, '!commands remove !hydrate', mod);
    expect(w.replies.at(-1)?.text).toBe('Removed !hydrate.');
    const before = w.replies.length;
    await say(harness, '!hydrate', { user: { id: 'u6' } });
    expect(w.replies).toHaveLength(before);
    await harness.stop();
  });

  it('refuses names that exist and viewers without rights', async () => {
    const w = world();
    w.modsMayEdit = true;
    const harness = await start(w);
    await say(harness, '!commands add commands hi', mod);
    expect(w.replies.at(-1)?.text).toBe('!commands already exists.');
    const before = w.replies.length;
    await say(harness, '!commands add x hi');
    expect(w.replies).toHaveLength(before);
    await harness.stop();
  });

  it('refuses to edit plugin and flows commands', async () => {
    const w = world();
    w.modsMayEdit = true;
    const harness = await start(w);
    await panel(harness, 'commands.create', { name: 'squeak', response: { kind: 'flows' } });
    await say(harness, '!commands edit squeak hi', mod);
    expect(w.replies.at(-1)?.text).toBe("!squeak doesn't reply with text.");
    await say(harness, '!commands remove commands', mod);
    expect(w.replies.at(-1)?.text).toBe("!commands can't be removed here.");
    await say(harness, '!commands remove squeak', mod);
    expect(w.replies.at(-1)?.text).toBe("!squeak can't be removed here.");
    await harness.stop();
  });

  it('shortens a long list to fit one chat message', async () => {
    const w = world();
    const harness = await start(w);
    for (let n = 0; n < 60; n += 1) {
      await panel(harness, 'commands.create', {
        name: `command_number_${String(n).padStart(2, '0')}`,
        response: { kind: 'text', template: 'x' },
      });
    }
    await say(harness, '!commands');
    const text = w.replies.at(-1)?.text ?? '';
    expect(text.length).toBeLessThanOrEqual(450);
    expect(text).toMatch(/^Commands: !command_number_00, !command_number_01, .* and \d+ more$/);
    await harness.stop();
  });

  it('answers There is no !x', async () => {
    const w = world();
    const harness = await start(w);
    await say(harness, '!commands remove nope', mod);
    expect(w.replies.at(-1)?.text).toBe("There's no !nope. Usage: !commands remove <command>");
    await harness.stop();
  });

  it('takes the name !commands and lists its entries', async () => {
    const w = world();
    const harness = await start(w);
    await expect(
      panel(harness, 'commands.create', { name: 'commands', response: { kind: 'flows' } }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'command-name-taken' } });
    expect(await panel(harness, 'commands.entryChoices', undefined)).toEqual(
      expect.arrayContaining([
        { value: 'commands:commands', label: '!commands' },
        { value: 'commands:commands add', label: '!commands add' },
      ]),
    );
    const list = (await panel(harness, 'commands.commands', undefined)) as {
      key: string;
      source: string;
      running: boolean;
    }[];
    expect(list).toContainEqual(
      expect.objectContaining({ key: 'commands:commands', source: 'builtin', running: true }),
    );
    await harness.stop();
  });
});

describe('the Command argument type', () => {
  it('names its problem by key', async () => {
    const { type } = createBuiltIn({
      listFor: () => [],
      add: () => Promise.resolve('added'),
      edit: () => Promise.resolve('edited'),
      remove: () => Promise.resolve('removed'),
      find: () => undefined,
      nameOf: () => '',
      mayChange: () => true,
    });
    const viewer = {
      id: 'u',
      login: 'u',
      displayName: 'U',
      platform: 'twitch',
      connection: 'twitch:x',
    };
    await expect(
      type.parse({ text: '!Nope', user: viewer, connection: 'twitch:x' }),
    ).resolves.toEqual({ ok: false, problem: 'notFound', values: { name: 'nope' } });
    expect(type.problems.notFound?.template).toBe("There's no !{name}.");
  });
});
