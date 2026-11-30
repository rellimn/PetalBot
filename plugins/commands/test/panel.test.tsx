// @vitest-environment happy-dom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PanelUser } from '@petalbot/sdk';
import { renderPluginUi } from '@petalbot/testing/ui';
import { BUILTIN_INFO } from '../src/builtin.ts';
import {
  NO_LIMITS,
  type CommandView,
  type OwnCommand,
  type PluginCommandInfo,
} from '../src/model.ts';
import { CommandsPage } from '../src/panel/CommandsPage.tsx';

const own = (command: Partial<OwnCommand> & Pick<OwnCommand, 'id' | 'name'>): CommandView => {
  const full: OwnCommand = {
    aliases: [],
    enabled: true,
    role: 'everyone',
    args: [],
    limits: NO_LIMITS,
    response: { kind: 'text', template: '' },
    ...command,
  };
  return {
    key: full.id,
    source: 'own',
    pluginId: null,
    running: true,
    name: full.name,
    aliases: full.aliases,
    enabled: full.enabled,
    own: full,
    plugin: null,
    overrides: null,
    conflict: null,
  };
};

const POINTS: PluginCommandInfo = {
  label: 'Points',
  name: 'points',
  aliases: [],
  entries: [
    {
      sub: null,
      args: [],
      role: 'everyone',
      limits: { ...NO_LIMITS, cooldownSeconds: 10 },
      replies: {
        balance: { label: 'Balance', template: 'You have {points}.', values: ['points'] },
        place: {
          label: 'One place',
          template: '{rank}. {viewer}',
          values: ['rank', 'viewer'],
          item: true,
          into: 'list',
          items: [
            { rank: 1, viewer: 'Robin' },
            { rank: 2, viewer: 'Kim' },
          ],
        },
      },
    },
    {
      sub: 'add',
      args: [
        { name: 'user', type: 'viewer', required: true },
        { name: 'amount', type: 'currency:amount', required: true },
      ],
      role: 'mod',
      limits: NO_LIMITS,
      replies: {
        added: { label: 'Added', template: 'Gave {amount}.', values: ['amount'] },
        notEnough: { label: 'Not enough', template: 'Not enough.', values: [], advanced: true },
      },
    },
  ],
};

const TOP: PluginCommandInfo = {
  label: 'Top list',
  name: 'top',
  aliases: [],
  entries: [
    {
      sub: null,
      args: [{ name: 'currency', type: 'word', required: false }],
      role: 'everyone',
      limits: NO_LIMITS,
      replies: { list: { label: 'Top list', template: 'Top: {list}', values: ['list'] } },
    },
  ],
};

const plugin = (
  key: string,
  info: PluginCommandInfo,
  more: Partial<CommandView> = {},
): CommandView => ({
  key,
  source: key === 'commands:commands' ? 'builtin' : 'plugin',
  pluginId: key.slice(0, key.indexOf(':')),
  running: true,
  name: info.name,
  aliases: info.aliases,
  enabled: true,
  own: null,
  plugin: info,
  overrides: null,
  conflict: null,
  ...more,
});

const SO = own({
  id: 'c-so',
  name: 'so',
  aliases: ['shoutout'],
  role: 'mod',
  args: [{ name: 'user', type: 'viewer', required: true }],
  response: { kind: 'flows' },
});
const DISCORD = own({
  id: 'c-discord',
  name: 'discord',
  response: { kind: 'text', template: 'Join {vars.deaths}' },
});
const LIST: CommandView[] = [
  DISCORD,
  SO,
  plugin('commands:commands', BUILTIN_INFO),
  plugin('currency:points', POINTS, {
    overrides: {
      entries: { add: { replies: { added: 'Gave {amount} now.', notEnough: 'You lack it.' } } },
    },
  }),
  plugin('currency:top', TOP),
];

interface Options {
  list?: CommandView[];
  user?: PanelUser;
  modsMayEdit?: boolean;
  flows?: unknown[];
}

const mod: PanelUser = { id: 'u-mod', name: 'mia', role: 'mod' };

async function open(options: Options = {}) {
  const requests: { method: string; path: string; body: unknown }[] = [];
  const ui = renderPluginUi(<CommandsPage />, {
    ...(options.user ? { user: options.user } : {}),
    http: (method, path, body) => {
      requests.push({ method, path, body });
      if (path === '/api/flows') return { flows: options.flows ?? [], variables: [] };
      if (path === '/api/flows/preview') return { text: 'preview', warnings: [], errors: [] };
      return undefined;
    },
  });
  const asMod = options.user?.role === 'mod';
  await waitFor(() => {
    expect(ui.server.calls('commands.commands')).toHaveLength(1);
    expect(ui.server.calls('core.permissions')).toHaveLength(asMod ? 1 : 0);
  });
  act(() => {
    ui.server.answer('commands.commands', options.list ?? LIST);
    if (asMod) {
      ui.server.answer('core.permissions', {
        mods: { 'commands.editCommands': options.modsMayEdit ?? false },
      });
    }
  });
  await waitFor(() => {
    expect(ui.server.calls('core.variables').length).toBeGreaterThan(0);
    expect(ui.server.calls('commands.argumentTypes').length).toBeGreaterThan(0);
  });
  act(() => {
    ui.server.answer('core.variables', [
      { id: 'v1', name: 'deaths', type: 'number', scope: 'global', modsMayUse: true },
    ]);
    ui.server.answer('commands.argumentTypes', [
      { id: 'commands:command', label: 'Command', placeholder: '<command>' },
      { id: 'currency:amount', label: 'Amount', placeholder: '<amount>' },
    ]);
  });
  await screen.findByRole('navigation', { name: 'Commands' });
  return { ...ui, requests };
}

const list = () => within(screen.getByRole('navigation', { name: 'Commands' }));
const select = async (label: string) => {
  await userEvent.click(list().getByRole('button', { name: new RegExp(`^${label}`) }));
};
const card = (title: string) => {
  const heading = screen.getByRole('heading', { name: title });
  const section = heading.closest('section');
  if (section === null) throw new Error(`no card ${title}`);
  return within(section);
};
/** A reply text's one-line row (a button named by its label, then its text). */
const replyRow = (label: string, hidden = false) =>
  screen.getByRole('button', { name: new RegExp(`^${label} `), hidden });
/** A reply text's whole line: the row and its Changed/reset marks. */
const lineOf = (row: HTMLElement) => {
  const line = row.closest('li');
  if (line === null) throw new Error('no line');
  return within(line);
};
const findReplyRow = async (label: string) =>
  await screen.findByRole('button', { name: new RegExp(`^${label} `) });
const lastInput = (calls: readonly Readonly<Record<string, unknown>>[]) => calls.at(-1)?.input;
/** Picks an item of the page header's "..." menu. */
const fromMenu = async (item: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: item }));
};
/** The shared leave dialog (it offers Save too while the changes can be saved). */
const guard = async () =>
  await screen.findByRole('dialog', { name: /^(Save your changes|Discard unsaved changes)\?$/ });

describe('Commands page', () => {
  it('header has a "..." menu with Argument messages and a tertiary New command with an icon', async () => {
    await open();
    const header = within(screen.getByRole('banner', { name: 'Page actions' }));
    const [more, create] = header.getAllByRole('button');
    expect(more?.getAttribute('aria-label')).toBe('More actions');
    expect(create?.textContent).toBe('New command');
    expect(create?.getAttribute('data-variant')).toBe('tertiary');
    expect(create?.querySelector('svg')).not.toBeNull();
    await userEvent.click(header.getByRole('button', { name: 'More actions' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Argument messages',
    ]);
  });

  it('shows LoadFailed with Retry when the commands query fails, and Retry loads the list', async () => {
    const ui = renderPluginUi(<CommandsPage />, { http: () => undefined });
    await waitFor(() => {
      expect(ui.server.calls('commands.commands')).toHaveLength(1);
    });
    act(() => {
      ui.server.fail('commands.commands', 'internal', 'Boom');
    });
    expect(await screen.findByText("Couldn't load commands.")).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Loading commands' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(ui.server.calls('commands.commands')).toHaveLength(2);
    });
    act(() => {
      ui.server.answer('commands.commands', LIST);
    });
    expect(await screen.findByRole('navigation', { name: 'Commands' })).toBeTruthy();
  });

  it('lists commands grouped with a filter', async () => {
    await open();
    // The panel shows the page title.
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.getByText('Your commands')).toBeTruthy();
    expect(list().getByRole('button', { name: /^!discord/ })).toBeTruthy();
    expect(list().getByRole('button', { name: /^!so/ })).toBeTruthy();
    expect(list().getByRole('button', { name: /^!commands/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Currency' })).toBeTruthy();
    expect(list().getByText('flows')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Filter commands'), 'po');
    expect(list().queryByRole('button', { name: /^!discord/ })).toBeNull();
    expect(list().getByRole('button', { name: /^!points/ })).toBeTruthy();
  });

  it('creates and edits a text command', async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'New command' }));
    const dialog = await screen.findByRole('dialog', { name: 'New command' });
    await userEvent.type(within(dialog).getByLabelText('Name'), '!Hydrate');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(server.calls('commands.create')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.create'))).toMatchObject({
      name: 'hydrate',
      response: { kind: 'text', template: '' },
    });
    act(() => {
      server.answer('commands.create', { ok: true, id: 'c-new' });
      server.emit('commands.changed', {});
    });
    await waitFor(() => {
      expect(server.calls('commands.commands')).toHaveLength(2);
    });
    act(() => {
      server.answer('commands.commands', [...LIST, own({ id: 'c-new', name: 'hydrate' })]);
    });
    await screen.findByRole('heading', { name: '!hydrate' });
    await userEvent.type(screen.getByRole('textbox', { name: 'Reply text' }), 'Drink water');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.update'))).toMatchObject({
      id: 'c-new',
      name: 'hydrate',
      response: { kind: 'text', template: 'Drink water' },
    });
  });

  it('edits arguments and limits', async () => {
    const { server } = await open();
    await select('!discord');
    await userEvent.click(screen.getByRole('button', { name: 'Add argument' }));
    const name = screen.getByLabelText<HTMLInputElement>('Argument 1 name');
    await userEvent.clear(name);
    await userEvent.type(name, 'count');
    await userEvent.selectOptions(screen.getByLabelText('Argument 1 type'), 'number');
    await userEvent.click(screen.getByLabelText('Argument 1 required'));
    await userEvent.type(screen.getByLabelText('Argument 1 default'), '1');
    expect(screen.getByText('Usage: !discord [count]')).toBeTruthy();
    const cooldown = card('Limits').getByLabelText<HTMLInputElement>('Cooldown');
    await userEvent.clear(cooldown);
    await userEvent.type(cooldown, '30');
    await userEvent.selectOptions(card('Limits').getByLabelText('Count limits'), 'each');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.update'))).toMatchObject({
      id: 'c-discord',
      args: [{ name: 'count', type: 'number', required: false, default: '1' }],
      limits: { cooldownSeconds: 30, countAcross: 'each' },
    });
  });

  it('warns before changing arguments flows use', async () => {
    const { server } = await open({
      flows: [
        {
          id: 'f1',
          name: 'Shoutout with clip',
          enabled: true,
          triggers: [
            {
              type: 'event',
              event: 'commands.command',
              major: 1,
              filter: { commandId: 'c-so' },
            },
          ],
        },
      ],
    });
    await select('!so');
    expect(await screen.findByRole('link', { name: 'Shoutout with clip' })).toBeTruthy();
    const name = screen.getByLabelText<HTMLInputElement>('Argument 1 name');
    await userEvent.clear(name);
    await userEvent.type(name, 'target');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('1 flow(s) use the argument user.')).toBeTruthy();
    expect(server.calls('commands.update')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
  });

  it('shows a badge for flows commands no flow uses', async () => {
    await open();
    await select('!so');
    expect(await screen.findByText('No flow uses this command')).toBeTruthy();
  });

  it('plugin commands with one entry show their usage', async () => {
    await open();
    await select('!top');
    expect(await screen.findByText('Usage: !top [currency]')).toBeTruthy();
  });

  it('edits a plugin command entry', async () => {
    const { server } = await open();
    await select('!points');
    expect(screen.queryByText(/decides what this command does/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'About this command' }));
    expect(
      await screen.findByText(
        'Currency decides what this command does. You can change its name, who can use it, its limits and its texts.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset texts to default' })).toBeNull();
    await userEvent.click(
      card('Subcommands').getByRole('button', { name: '!points add @user <amount>' }),
    );
    await userEvent.click(replyRow('Added'));
    const reply = await screen.findByRole('textbox', { name: 'Added' });
    expect((reply as HTMLTextAreaElement).value).toBe('Gave {amount} now.');
    await userEvent.clear(reply);
    await userEvent.type(reply, 'Plus {{amount}');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.updatePlugin')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.updatePlugin'))).toMatchObject({
      key: 'currency:points',
      overrides: { entries: { add: { replies: { added: 'Plus {amount}' } } } },
    });
  });

  it('plugin replies have headers and failure replies are folded', async () => {
    await open();
    await select('!commands');
    await userEvent.click(
      card('Subcommands').getByRole('button', { name: '!commands add <name> <text...>' }),
    );
    expect((await findReplyRow('Added')).closest('details')).toBeNull();
    const fold = screen.getByText('More options').closest('details');
    expect(fold?.open).toBe(false);
    for (const name of ['Name taken', 'Bad name', 'Too many commands', 'Not allowed']) {
      expect(replyRow(name, true).closest('details')).toBe(fold);
    }
    expect(
      screen.getByRole('textbox', { name: 'Usage reply', hidden: true }).closest('details'),
    ).toBe(fold);
    await userEvent.click(replyRow('Added'));
    expect(await screen.findByRole('textbox', { name: 'Added' })).toBeTruthy();
    expect(screen.getByText('Added', { selector: 'label' })).toBeTruthy();
  });

  it('edits a list item text', async () => {
    const { server } = await open();
    await select('!points');
    await userEvent.click(await findReplyRow('One place'));
    const place = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'One place' });
    expect(place.value).toBe('{rank}. {viewer}');
    expect(screen.getByText('In the list: 1. Robin, 2. Kim')).toBeTruthy();
    await userEvent.clear(place);
    await userEvent.type(place, '#{{rank} {{viewer}');
    expect(screen.getByText('In the list: #1 Robin, #2 Kim')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.updatePlugin')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.updatePlugin'))).toMatchObject({
      overrides: { entries: { '': { replies: { place: '#{rank} {viewer}' } } } },
    });
  });

  it('a reply without advanced stays visible', async () => {
    await open();
    await select('!points');
    expect((await findReplyRow('Balance')).closest('details')).toBeNull();
  });

  it('lists plugin reply texts one line each', async () => {
    await open();
    await select('!points');
    await findReplyRow('Balance');
    expect(screen.queryByRole('textbox', { name: 'Balance' })).toBeNull();
    expect(within(replyRow('Balance')).getByText('You have {points}.')).toBeTruthy();
    expect(within(replyRow('Balance')).queryByText('Changed')).toBeNull();
    await userEvent.click(
      card('Subcommands').getByRole('button', { name: '!points add @user <amount>' }),
    );
    expect(lineOf(await findReplyRow('Added')).getByText('Changed')).toBeTruthy();
  });

  it('opening another reply text closes the first', async () => {
    await open();
    await select('!points');
    await userEvent.click(await findReplyRow('Balance'));
    expect(await screen.findByRole('textbox', { name: 'Balance' })).toBeTruthy();
    await userEvent.click(replyRow('One place'));
    expect(await screen.findByRole('textbox', { name: 'One place' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Balance' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'One place' })).toBeNull();
    expect(document.activeElement).toBe(replyRow('One place'));
  });

  it('one reply text is open at a time, also under More options', async () => {
    await open();
    await select('!commands');
    await userEvent.click(
      card('Subcommands').getByRole('button', { name: '!commands add <name> <text...>' }),
    );
    await userEvent.click(await findReplyRow('Added'));
    await userEvent.click(screen.getByText('More options'));
    await userEvent.click(replyRow('Name taken'));
    expect(await screen.findByRole('textbox', { name: 'Name taken' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Added' })).toBeNull();
  });

  it('keeps an edited reply text when its editor closes', async () => {
    const { server } = await open();
    await select('!points');
    await userEvent.click(await findReplyRow('Balance'));
    await userEvent.type(screen.getByRole('textbox', { name: 'Balance' }), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(within(replyRow('Balance')).getByText('You have {points}.!')).toBeTruthy();
    expect(lineOf(replyRow('Balance')).getByText('Changed')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.updatePlugin')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.updatePlugin'))).toMatchObject({
      overrides: { entries: { '': { replies: { balance: 'You have {points}.!' } } } },
    });
  });

  it('own command text boxes have headers', async () => {
    await open();
    await select('!discord');
    expect(await screen.findByRole('textbox', { name: 'Reply text' })).toBeTruthy();
    const usage = card('Arguments').getByRole('textbox', { name: 'Usage reply', hidden: true });
    expect(usage.closest('details')?.querySelector('summary')?.textContent).toBe('More options');
  });

  it('keeps a draft when the list refreshes', async () => {
    const { server } = await open();
    await select('!discord');
    const text = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' });
    await userEvent.type(text, ' now');
    act(() => {
      server.emit('commands.changed', {});
    });
    await waitFor(() => {
      expect(server.calls('commands.commands')).toHaveLength(2);
    });
    act(() => {
      server.answer('commands.commands', [
        own({
          id: 'c-discord',
          name: 'discord',
          enabled: false,
          response: { kind: 'text', template: 'Join {vars.deaths}' },
        }),
        ...LIST.slice(1),
      ]);
    });
    await waitFor(() => {
      expect(
        screen.getByRole<HTMLInputElement>('switch', { name: 'On' }).getAttribute('aria-checked'),
      ).toBe('false');
    });
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' }).value).toBe(
      'Join {vars.deaths} now',
    );
  });

  it('is read-only for mods without edit rights', async () => {
    await open({ user: mod, modsMayEdit: false });
    expect(screen.queryByRole('button', { name: 'New command' })).toBeNull();
    expect(screen.getByText("Mods can't edit commands.")).toBeTruthy();
    await select('!discord');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Name').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});

const PROBLEMS = [
  {
    type: '',
    label: 'General',
    pluginId: null,
    problems: {
      missing: {
        label: 'Missing argument',
        template: 'Missing <{argument}>.',
        values: ['argument'],
        current: 'Missing <{argument}>.',
      },
    },
  },
  {
    type: 'number',
    label: 'Number',
    pluginId: null,
    problems: {
      notANumber: {
        label: 'Not a number',
        template: '"{word}" isn\'t a number.',
        values: ['word'],
        current: 'Numbers only!',
      },
      tooSmall: {
        label: 'Too small',
        template: '"{word}" is less than {min}.',
        values: ['word', 'min'],
        current: '"{word}" is less than {min}.',
      },
      tooLarge: {
        label: 'Too large',
        template: '"{word}" is more than {max}.',
        values: ['word', 'max'],
        current: '"{word}" is over {maximum}.',
      },
    },
  },
  {
    type: 'currency:amount',
    label: 'Amount',
    pluginId: 'currency',
    problems: {
      tooMuch: {
        label: 'More than you have',
        template: 'You only have {balance}.',
        values: ['word', 'balance'],
        current: 'You only have {balance}.',
      },
    },
  },
];

async function openMessages(options: Options = {}) {
  const ui = await open(options);
  await fromMenu('Argument messages');
  await waitFor(() => {
    expect(ui.server.calls('commands.problemTexts').length).toBeGreaterThan(0);
  });
  act(() => {
    ui.server.answer('commands.problemTexts', PROBLEMS);
  });
  await screen.findByRole('heading', { name: 'Number' });
  return ui;
}

const message = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) });

describe('Argument messages', () => {
  it('shows only changed messages', async () => {
    await openMessages();
    await userEvent.click(screen.getByRole('switch', { name: 'Only changed' }));
    expect(message('Not a number')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Too small/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Amount (Currency)' })).toBeNull();
    await userEvent.click(screen.getByText('Only changed'));
    expect(message('Too small')).toBeTruthy();
  });

  it('combines only changed with the filter', async () => {
    await openMessages();
    await userEvent.click(screen.getByRole('switch', { name: 'Only changed' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter messages' }), 'numbers');
    expect(message('Not a number')).toBeTruthy();
    await userEvent.clear(screen.getByRole('textbox', { name: 'Filter messages' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter messages' }), 'small');
    expect(screen.getByText('No messages match the filter')).toBeTruthy();
  });

  it('says when no messages are changed', async () => {
    const ui = await openMessages();
    const before = ui.server.calls('commands.problemTexts').length;
    act(() => {
      ui.server.emit('commands.changed', {});
    });
    await waitFor(() => {
      expect(ui.server.calls('commands.problemTexts').length).toBeGreaterThan(before);
    });
    act(() => {
      ui.server.answer(
        'commands.problemTexts',
        PROBLEMS.map((group) => ({
          ...group,
          problems: Object.fromEntries(
            Object.entries(group.problems).map(([key, p]) => [key, { ...p, current: p.template }]),
          ),
        })),
      );
    });
    await userEvent.click(screen.getByRole('switch', { name: 'Only changed' }));
    expect(await screen.findByText('No changed messages')).toBeTruthy();
  });

  it('lists argument messages one line each', async () => {
    await openMessages();
    expect(screen.queryByRole('textbox', { name: 'Too small' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Amount (Currency)' })).toBeTruthy();
    expect(lineOf(message('Not a number')).getByText('Changed')).toBeTruthy();
    expect(lineOf(message('Too small')).queryByText('Changed')).toBeNull();
    expect(within(message('Not a number')).getByText('Numbers only!')).toBeTruthy();
  });

  it('edits an argument message and saves it', async () => {
    const { server } = await openMessages();
    await userEvent.click(message('Too small'));
    const box = await screen.findByRole('textbox', { name: 'Too small' });
    await userEvent.clear(box);
    await userEvent.type(box, 'At least {{min}!');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.setProblemText')).toHaveLength(1);
    });
    // One message, not the whole type.
    expect(lastInput(server.calls('commands.setProblemText'))).toEqual({
      type: 'number',
      key: 'tooSmall',
      text: 'At least {min}!',
    });
    expect(server.calls('commands.setProblemTexts')).toHaveLength(0);
    act(() => {
      server.answer('commands.setProblemText', { ok: true });
    });
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Too small' })).toBeNull();
    });
  });

  it('opening another row closes the first', async () => {
    await openMessages();
    await userEvent.click(message('Too small'));
    await screen.findByRole('textbox', { name: 'Too small' });
    await userEvent.click(message('Missing argument'));
    expect(await screen.findByRole('textbox', { name: 'Missing argument' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Too small' })).toBeNull();
  });

  it('filters argument messages', async () => {
    await openMessages();
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter messages' }), 'small');
    expect(message('Too small')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Not a number/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'General' })).toBeNull();
  });

  it('argument messages are read-only for mods without edit rights', async () => {
    await openMessages({ user: mod, modsMayEdit: false });
    expect(screen.getByText('Numbers only!')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Too small/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('selecting a command leaves argument messages', async () => {
    await openMessages();
    await select('!discord');
    expect(screen.queryByRole('heading', { name: 'Number' })).toBeNull();
  });
});

describe('Commands page fixes', () => {
  it('blocks saving a reply with an unknown value', async () => {
    await open();
    await select('!discord');
    const reply = screen.getByRole('textbox', { name: 'Reply text' });
    await userEvent.clear(reply);
    await userEvent.type(reply, 'Hi {{nope}');
    expect(screen.getByRole('alert').textContent).toMatch(/^Unknown value \{nope\}\./);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  const replyText = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' });

  it('switching commands with unsaved changes asks once through the shared guard', async () => {
    await open();
    await select('!discord');
    await userEvent.type(replyText(), '!');
    await select('!so');
    const dialog = await guard();
    expect(screen.queryByText('Discard changes?')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(replyText().value).toBe('Join {vars.deaths}!');
    expect(screen.queryAllByRole('dialog', { hidden: true })).toHaveLength(0);
    await select('!so');
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('heading', { name: '!so' })).toBeTruthy();
    await select('!discord');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(replyText().value).toBe('Join {vars.deaths}');
  });

  it('opening Argument messages with unsaved changes asks first', async () => {
    await open();
    await select('!discord');
    await userEvent.type(replyText(), '!');
    await fromMenu('Argument messages');
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Keep editing' }));
    expect(replyText().value).toBe('Join {vars.deaths}!');
    await fromMenu('Argument messages');
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('status', { name: 'Loading argument messages' })).toBeTruthy();
  });

  it('the back link asks before dropping unsaved changes', async () => {
    const { container } = await open();
    await select('!discord');
    const layout = container.querySelector('[data-show]');
    expect(layout?.getAttribute('data-show')).toBe('detail');
    await userEvent.type(replyText(), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Commands' }));
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Keep editing' }));
    expect(layout?.getAttribute('data-show')).toBe('detail');
    expect(replyText().value).toBe('Join {vars.deaths}!');
    await userEvent.click(screen.getByRole('button', { name: 'Commands' }));
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(layout?.getAttribute('data-show')).toBe('list');
    });
    expect(replyText().value).toBe('Join {vars.deaths}');
  });

  it('mods see a note with a link to Permissions', async () => {
    await open({ user: mod, modsMayEdit: false });
    await userEvent.click(screen.getByRole('button', { name: 'About editing commands' }));
    const link = await screen.findByRole('link', { name: 'Permissions' });
    expect(link.getAttribute('href')).toBe('/admin/permissions');
    // Argument messages stay readable.
    await fromMenu('Argument messages');
    expect(await screen.findByRole('status', { name: 'Loading argument messages' })).toBeTruthy();
  });

  it('argument messages explain themselves', async () => {
    await openMessages();
    // The heading is named by its text alone (the (i) button sits outside it).
    expect(screen.getByRole('heading', { name: 'Argument messages', level: 2 })).toBeTruthy();
    expect(screen.queryByText(/What a viewer is told/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'About argument messages' }));
    expect(
      await screen.findByText(
        "What a viewer is told when a word doesn't fit a command's argument. Each command's usage reply shows it as {problem}.",
      ),
    ).toBeTruthy();
    expect(within(message('Not a number')).getByText('Numbers only!').getAttribute('title')).toBe(
      'Numbers only!',
    );
  });

  it('marks a stored message with an unknown value and blocks saving one', async () => {
    await openMessages();
    expect(within(message('Too large')).getByText('Unknown value')).toBeTruthy();
    await userEvent.click(message('Too small'));
    const box = await screen.findByRole('textbox', { name: 'Too small' });
    expect(screen.getByText('Default: "{word}" is less than {min}.')).toBeTruthy();
    await userEvent.type(box, ' {{minimum}');
    expect(screen.getByRole('alert').textContent).toBe(
      'Unknown value {minimum}. Values: word, min.',
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  it('moves focus into an opened message and back to its line', async () => {
    await openMessages();
    await userEvent.click(message('Too small'));
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Too small' });
    expect(document.activeElement).toBe(box);
    expect(box.selectionStart).toBe(box.value.length);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Too small' })).toBeNull();
    expect(document.activeElement).toBe(message('Too small'));
  });
});

describe('New command dialog', () => {
  const openDialog = async (options: Options = {}) => {
    const ui = await open(options);
    await userEvent.click(screen.getByRole('button', { name: 'New command' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New command' }));
    return { ...ui, dialog, name: () => dialog.getByLabelText<HTMLInputElement>('Name') };
  };

  it('the name box has the focus when the dialog opens', async () => {
    const { name } = await openDialog();
    await waitFor(() => {
      expect(document.activeElement).toBe(name());
    });
  });

  it('opening a plugin command logs no React key warnings', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await open();
      await select('!points');
      await findReplyRow('Balance');
      expect(errors.mock.calls.map((call) => String(call[0]))).not.toContainEqual(
        expect.stringContaining('same key'),
      );
    } finally {
      errors.mockRestore();
    }
  });

  it('Enter with an empty name shows Enter a name and sends nothing', async () => {
    const { server, dialog, name } = await openDialog();
    expect(dialog.queryByText('Without the !, e.g. hydrate')).toBeNull();
    expect(name().placeholder).toBe('hydrate');
    await userEvent.type(name(), '{Enter}');
    expect(await dialog.findByText('Enter a name')).toBeTruthy();
    expect(name().getAttribute('aria-invalid')).toBe('true');
    expect(server.calls('commands.create')).toHaveLength(0);
  });

  it('an invalid name shows the fix', async () => {
    const { server, dialog, name } = await openDialog();
    await userEvent.type(name(), 'hy-drate');
    await userEvent.click(dialog.getByRole('button', { name: 'Create' }));
    expect(await dialog.findByText('Use letters, digits and _ (at most 30)')).toBeTruthy();
    expect(server.calls('commands.create')).toHaveLength(0);
  });

  it('a taken name shows !discord already exists and keeps the dialog', async () => {
    const { server, dialog, name } = await openDialog();
    await userEvent.type(name(), 'Discord{Enter}');
    await waitFor(() => {
      expect(server.calls('commands.create')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.create', {
        ok: false,
        reason: 'custom',
        error: { code: 'command-name-taken', name: 'discord' },
        message: '!discord already exists.',
      });
    });
    expect(await dialog.findByText('!discord already exists')).toBeTruthy();
    expect(name().value).toBe('Discord');
    expect(screen.getByRole('dialog', { name: 'New command' })).toBeTruthy();
  });

  it('too many commands shows the maximum on the field', async () => {
    const { server, dialog, name } = await openDialog();
    await userEvent.type(name(), 'hydrate{Enter}');
    await waitFor(() => {
      expect(server.calls('commands.create')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.create', {
        ok: false,
        reason: 'custom',
        error: { code: 'too-many-commands' },
        message: 'Too many.',
      });
    });
    expect(await dialog.findByText('You have the maximum of 200 commands')).toBeTruthy();
  });

  it('a rejected call shows Could not create the command.', async () => {
    const { server, dialog, name } = await openDialog();
    await userEvent.type(name(), 'hydrate{Enter}');
    await waitFor(() => {
      expect(server.calls('commands.create')).toHaveLength(1);
    });
    act(() => {
      server.fail('commands.create', 'internal', 'Boom');
    });
    expect(await dialog.findByText('Could not create the command.')).toBeTruthy();
    expect(name().value).toBe('hydrate');
  });

  it('Enter twice while pending creates once', async () => {
    const { server, name } = await openDialog();
    await userEvent.type(name(), 'hydrate{Enter}{Enter}');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(server.calls('commands.create')).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(server.calls('commands.create')).toHaveLength(1);
  });

  it('creating while an edit is dirty keeps the draft on Keep editing', async () => {
    const ui = await open();
    await select('!discord');
    const text = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' });
    await userEvent.type(text, '!');
    await userEvent.click(screen.getByRole('button', { name: 'New command' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New command' }));
    await userEvent.type(dialog.getByLabelText('Name'), 'hydrate{Enter}');
    await waitFor(() => {
      expect(ui.server.calls('commands.create')).toHaveLength(1);
    });
    act(() => {
      ui.server.answer('commands.create', { ok: true, id: 'c-new' });
    });
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('dialog', { name: 'New command' })).toBeNull();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' }).value).toBe(
      'Join {vars.deaths}!',
    );
  });
});

describe('own command editor', () => {
  const footer = () => {
    const save = screen.getByRole('button', { name: 'Save' });
    const element = save.closest('footer');
    if (element === null) throw new Error('no footer');
    return within(element);
  };

  it('aliases are tags with !', async () => {
    const { server } = await open();
    await select('!so');
    expect(screen.getByText('!shoutout')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Aliases'), 'p,');
    expect(screen.getByText('!p')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.update'))).toMatchObject({
      id: 'c-so',
      aliases: ['shoutout', 'p'],
    });
  });

  it('the name has a fixed ! and an invalid name blocks Save with the fix', async () => {
    await open();
    await select('!discord');
    const name = screen.getByLabelText<HTMLInputElement>('Name');
    expect(name.value).toBe('discord');
    await userEvent.type(name, '-x');
    // By the field, and as the reason Save is blocked.
    expect(screen.getAllByText('Use letters, digits and _ (at most 30)')).toHaveLength(2);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  it('a taken name on save shows the error on Name and keeps the draft', async () => {
    const { server } = await open();
    await select('!discord');
    const name = screen.getByLabelText<HTMLInputElement>('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'so');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.update', {
        ok: false,
        reason: 'custom',
        error: { code: 'command-name-taken', name: 'so' },
        message: '!so already exists.',
      });
    });
    expect(await screen.findAllByText('!so already exists')).toHaveLength(2);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(name.value).toBe('so');
  });

  it('a failed save toasts and keeps the draft', async () => {
    const { server } = await open();
    await select('!discord');
    await userEvent.type(screen.getByRole('textbox', { name: 'Reply text' }), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    act(() => {
      server.fail('commands.update', 'internal', 'Boom');
    });
    expect((await screen.findAllByText('Could not save the command')).length).toBeGreaterThan(0);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' }).value).toBe(
      'Join {vars.deaths}!',
    );
    expect(footer().getByText('Unsaved changes')).toBeTruthy();
  });

  it('unknown values block Save with the reason in the footer', async () => {
    await open();
    await select('!discord');
    await userEvent.type(screen.getByRole('textbox', { name: 'Reply text' }), ' {{nope}');
    expect(footer().getByText('Fix the unknown values in the texts')).toBeTruthy();
  });

  it('0 caps show No cap and an emptied cap saves 0', async () => {
    const { server } = await open();
    await select('!discord');
    const limits = card('Limits');
    const perShow = limits.getByLabelText<HTMLInputElement>('Uses per stream');
    expect(perShow.value).toBe('');
    expect(perShow.placeholder).toBe('No cap');
    await userEvent.type(perShow, '5');
    await userEvent.clear(perShow);
    const cooldown = limits.getByLabelText<HTMLInputElement>('Cooldown');
    await userEvent.clear(cooldown);
    await userEvent.type(cooldown, '30');
    expect(limits.getAllByText('s').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.update'))).toMatchObject({
      limits: { perShow: 0, cooldownSeconds: 30 },
    });
  });

  it('Delete is in the "..." menu and asks first', async () => {
    const { server } = await open();
    await select('!discord');
    await userEvent.click(screen.getByRole('button', { name: 'More actions for !discord' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete !discord?' });
    expect(server.calls('commands.remove')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(server.calls('commands.remove')).toHaveLength(1);
    });
  });

  it('mods see the editor read-only with tags and no menu', async () => {
    await open({ user: mod, modsMayEdit: false });
    await select('!so');
    expect(screen.getByText('!shoutout')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove !shoutout' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for !so' })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('switch', { name: 'On' }).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('Response uses a segmented control', async () => {
    const { server } = await open();
    await select('!discord');
    const group = within(screen.getByRole('group', { name: 'Response' }));
    expect(group.getByRole('button', { name: 'Text' }).getAttribute('aria-pressed')).toBe('true');
    expect(group.getByRole('button', { name: 'Text' }).getAttribute('data-variant')).toBeNull();
    await userEvent.click(group.getByRole('button', { name: 'Handled by flows' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.update'))).toMatchObject({
      response: { kind: 'flows' },
    });
  });

  it('the usage reply shows its default as the placeholder', async () => {
    await open();
    await select('!so');
    const usage = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Usage reply',
      hidden: true,
    });
    expect(usage.placeholder).toBe('{problem} Usage: !so @user');
  });
});

describe('plugin command editor', () => {
  const footer = () => {
    const element = screen.getByRole('button', { name: 'Save' }).closest('footer');
    if (element === null) throw new Error('no footer');
    return within(element);
  };
  const toAdd = async () => {
    await userEvent.click(
      card('Subcommands').getByRole('button', { name: '!points add @user <amount>' }),
    );
  };

  it('a changed reply shows Changed and resets into the draft', async () => {
    const { server } = await open();
    await select('!points');
    await toAdd();
    const added = lineOf(await findReplyRow('Added'));
    expect(added.getByText('Changed')).toBeTruthy();
    await userEvent.click(added.getByRole('button', { name: 'Reset to default' }));
    expect(lineOf(replyRow('Added')).queryByText('Changed')).toBeNull();
    expect(within(replyRow('Added')).getByText('Gave {amount}.')).toBeTruthy();
    expect(footer().getByText('Unsaved changes')).toBeTruthy();
    expect(server.calls('commands.updatePlugin')).toHaveLength(0);
    await userEvent.click(footer().getByRole('button', { name: 'Discard' }));
    expect(within(replyRow('Added')).getByText('Gave {amount} now.')).toBeTruthy();
  });

  it('a changed name shows Changed and resets to the default', async () => {
    await open();
    await select('!points');
    const name = screen.getByLabelText<HTMLInputElement>('Name');
    expect(screen.queryByRole('button', { name: 'Reset to default' })).toBeNull();
    await userEvent.type(name, 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(name.value).toBe('points');
    expect(document.activeElement).toBe(name);
  });

  it('a changed role or limit can be reset on its own', async () => {
    await open();
    await select('!points');
    const cooldown = screen.getByLabelText<HTMLInputElement>('Cooldown');
    await userEvent.clear(cooldown);
    await userEvent.type(cooldown, '30');
    await userEvent.selectOptions(screen.getByLabelText('Who can use it'), 'vip');
    expect(screen.getAllByRole('button', { name: 'Reset to default' })).toHaveLength(2);
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Reset to default' })[1] ?? cooldown,
    );
    expect(cooldown.value).toBe('10');
  });

  it('Reset all to defaults clears a change in an unselected subcommand', async () => {
    const { server } = await open();
    await select('!points');
    await userEvent.click(screen.getByRole('button', { name: 'More actions for !points' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reset all to defaults' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(footer().getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.updatePlugin')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.updatePlugin'))).toEqual({
      key: 'currency:points',
      overrides: { entries: {} },
    });
  });

  it('Reset all to defaults is disabled when nothing differs', async () => {
    await open();
    await select('!top');
    await userEvent.click(screen.getByRole('button', { name: 'More actions for !top' }));
    const item = await screen.findByRole('menuitem', { name: 'Reset all to defaults' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('menuitem', { name: 'Remove' })).toBeNull();
  });

  it('More options opens when an advanced reply is changed', async () => {
    await open();
    await select('!points');
    await toAdd();
    const fold = screen.getByText('More options').closest('details');
    expect(fold?.open).toBe(true);
  });

  it('a stopped command offers Remove and calls removePlugin after confirming', async () => {
    const { server } = await open({
      list: [...LIST.slice(0, 4), plugin('currency:top', TOP, { running: false })],
    });
    await select('!top');
    expect(
      screen.getByText('Currency is not running. The command is off until it runs again.'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for !top' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove !top?' }));
    expect(
      dialog.getByText(
        'Its changes are forgotten and its names freed. If Currency runs again, the command comes back with its defaults.',
      ),
    ).toBeTruthy();
    expect(server.calls('commands.removePlugin')).toHaveLength(0);
    await userEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(server.calls('commands.removePlugin')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.removePlugin'))).toEqual({ key: 'currency:top' });
  });

  it('mods see Changed but no reset buttons or menu', async () => {
    await open({ user: mod, modsMayEdit: false });
    await select('!points');
    await toAdd();
    expect(
      lineOf(await screen.findByText('Added', { selector: 'span' })).getByText('Changed'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to default' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for !points' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Added / })).toBeNull();
  });
});

describe('Argument messages surface', () => {
  it('Close returns to the command editor', async () => {
    await openMessages();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('heading', { name: '!discord' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Number' })).toBeNull();
  });

  it('Reset puts the default into the draft without saving', async () => {
    const { server } = await openMessages();
    await userEvent.click(message('Not a number'));
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Not a number' });
    await userEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(box.value).toBe('"{word}" isn\'t a number.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.calls('commands.setProblemText')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.setProblemText')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.setProblemText'))).toEqual({
      type: 'number',
      key: 'notANumber',
      text: null,
    });
  });

  it('a failed save toasts and keeps the editor open', async () => {
    const { server } = await openMessages();
    await userEvent.click(message('Too small'));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Too small' }), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.setProblemText')).toHaveLength(1);
    });
    act(() => {
      server.fail('commands.setProblemText', 'internal', 'Boom');
    });
    expect((await screen.findAllByText('Could not save the message')).length).toBeGreaterThan(0);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Too small' }).value).toBe(
      '"{word}" is less than {min}.!',
    );
  });

  it('switching lines with a changed draft asks through the shared guard', async () => {
    await openMessages();
    await userEvent.click(message('Too small'));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Too small' }), '!');
    await userEvent.click(message('Missing argument'));
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Too small' }).value).toBe(
      '"{word}" is less than {min}.!',
    );
    await userEvent.click(message('Missing argument'));
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('textbox', { name: 'Missing argument' })).toBeTruthy();
    expect(screen.queryByText('Discard changes?')).toBeNull();
  });

  it('selecting a command with a changed message asks first', async () => {
    await openMessages();
    await userEvent.click(message('Too small'));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Too small' }), '!');
    await select('!so');
    await userEvent.click(within(await guard()).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('heading', { name: '!so' })).toBeTruthy();
  });

  it('a failed load shows LoadFailed', async () => {
    const ui = await open();
    await fromMenu('Argument messages');
    await waitFor(() => {
      expect(ui.server.calls('commands.problemTexts').length).toBeGreaterThan(0);
    });
    act(() => {
      ui.server.fail('commands.problemTexts', 'internal', 'Boom');
    });
    expect(await screen.findByText("Couldn't load argument messages.")).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(ui.server.calls('commands.problemTexts')).toHaveLength(2);
    });
  });
});

describe('review fixes', () => {
  const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
  const refresh = async (
    server: Awaited<ReturnType<typeof open>>['server'],
    next: CommandView[],
  ) => {
    const before = server.calls('commands.commands').length;
    act(() => {
      server.emit('commands.changed', {});
    });
    await waitFor(() => {
      expect(server.calls('commands.commands')).toHaveLength(before + 1);
    });
    act(() => {
      server.answer('commands.commands', next);
    });
  };

  it('switching an own command off leaves the editor clean and Save keeps it off', async () => {
    const { server } = await open();
    await select('!discord');
    await userEvent.click(screen.getByRole('switch', { name: 'On' }));
    expect(server.calls('commands.setEnabled')).toHaveLength(1);
    await refresh(server, [
      { ...DISCORD, enabled: false, own: { ...DISCORD.own, enabled: false } } as CommandView,
      ...LIST.slice(1),
    ]);
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'On' }).getAttribute('aria-checked')).toBe('false');
    });
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(saveButton().disabled).toBe(true);
    await userEvent.type(screen.getByRole('textbox', { name: 'Reply text' }), '!');
    await userEvent.click(saveButton());
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.update'))).toMatchObject({ enabled: false });
  });

  it('switching a plugin command off leaves the editor clean and Save sends no enabled', async () => {
    const { server } = await open();
    await select('!top');
    await userEvent.click(screen.getByRole('switch', { name: 'On' }));
    await refresh(server, [
      ...LIST.slice(0, 4),
      plugin('currency:top', TOP, { enabled: false, overrides: { enabled: false, entries: {} } }),
    ]);
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'On' }).getAttribute('aria-checked')).toBe('false');
    });
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    const name = screen.getByLabelText<HTMLInputElement>('Name');
    await userEvent.type(name, 'x');
    await userEvent.click(saveButton());
    await waitFor(() => {
      expect(server.calls('commands.updatePlugin')).toHaveLength(1);
    });
    const sent = lastInput(server.calls('commands.updatePlugin')) as { overrides: object };
    expect(sent.overrides).not.toHaveProperty('enabled');
  });

  it('a taken alias on save shows the error on Aliases and keeps the draft', async () => {
    const { server } = await open();
    await select('!so');
    const aliases = screen.getByLabelText('Aliases');
    await userEvent.type(aliases, 'discord,');
    await userEvent.click(saveButton());
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.update', {
        ok: false,
        reason: 'custom',
        error: { code: 'command-name-taken', name: 'discord' },
        message: '!discord already exists.',
      });
    });
    expect((await screen.findAllByText('!discord already exists')).length).toBeGreaterThan(0);
    expect(aliases.getAttribute('aria-invalid')).toBe('true');
    // The alias is still in the draft (a chip with its remove button).
    expect(screen.getByRole('button', { name: 'Remove !discord' })).toBeTruthy();
  });

  it('an invalid alias shows the fix on Aliases and blocks Save', async () => {
    await open();
    await select('!so');
    await userEvent.type(screen.getByLabelText('Aliases'), 'a-b,');
    expect(
      screen.getAllByText('!a-b: use letters, digits and _ (at most 30)').length,
    ).toBeGreaterThan(0);
    expect(saveButton().disabled).toBe(true);
  });

  it('an alias that repeats the name is refused on Aliases', async () => {
    await open();
    await select('!so');
    await userEvent.type(screen.getByLabelText('Aliases'), 'so,');
    expect(screen.getAllByText("An alias can't repeat the name").length).toBeGreaterThan(0);
    expect(saveButton().disabled).toBe(true);
  });

  it('Text -> Handled by flows -> Text keeps the reply text and leaves the editor clean', async () => {
    await open();
    await select('!discord');
    const group = within(screen.getByRole('group', { name: 'Response' }));
    await userEvent.click(group.getByRole('button', { name: 'Handled by flows' }));
    await userEvent.click(group.getByRole('button', { name: 'Text' }));
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' }).value).toBe(
      'Join {vars.deaths}',
    );
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });
});

describe('argument checks in the editor', () => {
  const footerNote = () => {
    const footer = screen.getByRole('button', { name: 'Save' }).closest('footer');
    if (footer === null) throw new Error('no footer');
    return within(footer);
  };
  const addArgument = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Add argument' }));
  };

  it('an optional argument before a required one shows the fix by Required and blocks Save', async () => {
    await open();
    await select('!discord');
    await addArgument();
    await addArgument();
    await userEvent.click(screen.getByLabelText('Argument 1 required'));
    const required = screen.getByLabelText('Argument 2 required');
    expect(screen.getByText('Make it optional: it comes after an optional argument')).toBeTruthy();
    expect(required.getAttribute('aria-invalid')).toBe('true');
    expect(footerNote().getByText('Fix the arguments')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  it('a text default on a number argument shows Not a number by the default', async () => {
    await open();
    await select('!discord');
    await addArgument();
    await userEvent.selectOptions(screen.getByLabelText('Argument 1 type'), 'number');
    await userEvent.click(screen.getByLabelText('Argument 1 required'));
    const fallback = screen.getByLabelText('Argument 1 default');
    await userEvent.type(fallback, 'lots');
    expect(screen.getByText('Enter a number')).toBeTruthy();
    expect(fallback.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  it('min above max shows the fix by Max', async () => {
    await open();
    await select('!discord');
    await addArgument();
    await userEvent.selectOptions(screen.getByLabelText('Argument 1 type'), 'number');
    await userEvent.type(screen.getByLabelText('Argument 1 min'), '5');
    await userEvent.type(screen.getByLabelText('Argument 1 max'), '1');
    expect(screen.getByText('Enter at least the min (5)')).toBeTruthy();
    expect(screen.getByLabelText('Argument 1 max').getAttribute('aria-invalid')).toBe('true');
  });

  it('two arguments with one name show the fix on the second', async () => {
    await open();
    await select('!discord');
    await addArgument();
    await addArgument();
    const second = screen.getByLabelText('Argument 2 name');
    await userEvent.clear(second);
    await userEvent.type(second, 'arg1');
    expect(screen.getByText('Another argument has this name')).toBeTruthy();
    expect(second.getAttribute('aria-invalid')).toBe('true');
  });

  it("type options sit on their own line, outside the argument's columns", async () => {
    await open();
    await select('!discord');
    await addArgument();
    await userEvent.selectOptions(screen.getByLabelText('Argument 1 type'), 'number');
    const options = screen.getByRole('group', { name: 'Argument 1 options' });
    const row = screen.getByRole('group', { name: 'Argument 1' });
    expect(row.contains(options)).toBe(false);
    expect(within(options).getByLabelText('Argument 1 min')).toBeTruthy();
  });
});

describe('page and editor details', () => {
  it('clicking the selected command while editing keeps the draft without asking', async () => {
    await open();
    await select('!discord');
    const text = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' });
    await userEvent.type(text, '!');
    await select('!discord');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply text' }).value).toBe(
      'Join {vars.deaths}!',
    );
  });

  it('removing a stopped command with unsaved changes says so, then returns to the list', async () => {
    const { server } = await open({
      list: [...LIST.slice(0, 4), plugin('currency:top', TOP, { running: false })],
    });
    await select('!top');
    await userEvent.type(screen.getByLabelText('Name'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'More actions for !top' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove !top?' }));
    expect(dialog.getByText(/Your unsaved changes are dropped too\./)).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(server.calls('commands.removePlugin')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.removePlugin', { ok: true });
    });
    // Back on the list: the first command is shown, not a spinner for the removed one.
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: '!discord' })).toBeTruthy();
    });
    expect(screen.getByRole('navigation', { name: 'Commands' })).toBeTruthy();
  });

  it("mods see Changed on a plugin command's changed usage reply", async () => {
    await open({
      user: mod,
      modsMayEdit: false,
      list: [
        ...LIST.slice(0, 3),
        plugin('currency:points', POINTS, {
          overrides: { entries: { '': { usage: 'Try {usage}' } } },
        }),
        plugin('currency:top', TOP),
      ],
    });
    await select('!points');
    const usage = screen.getByText('Try {usage}');
    const block = usage.closest('div');
    if (block === null) throw new Error('no block');
    expect(within(block).getByText('Changed')).toBeTruthy();
  });

  it('the plugin command heading is named without its info button', async () => {
    await open();
    await select('!points');
    expect(screen.getByRole('heading', { level: 2, name: '!points from Currency' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About this command' })).toBeTruthy();
  });
});

describe('Escape in an argument message', () => {
  it('asks before dropping a changed message; Keep editing keeps it', async () => {
    await openMessages();
    await userEvent.click(message('Too small'));
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Too small' });
    await userEvent.type(box, '!');
    await userEvent.keyboard('{Escape}');
    const dialog = within(await guard());
    await userEvent.click(dialog.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Too small' }).value).toMatch(
      /!$/,
    );
  });

  it('closes an unchanged message at once', async () => {
    await openMessages();
    await userEvent.click(message('Too small'));
    await screen.findByRole('textbox', { name: 'Too small' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Too small' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Save in the leave dialog', () => {
  it('switching commands with unsaved changes can save first, then switches', async () => {
    const { server } = await open();
    await select('!discord');
    await userEvent.type(screen.getByRole('textbox', { name: 'Reply text' }), '!');
    await select('!so');
    const dialog = within(await screen.findByRole('dialog', { name: 'Save your changes?' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    expect(lastInput(server.calls('commands.update'))).toMatchObject({
      id: 'c-discord',
      response: { kind: 'text', template: 'Join {vars.deaths}!' },
    });
    act(() => {
      server.answer('commands.update', { ok: true });
    });
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: '!so' })).toBeTruthy();
    });
  });

  it('a failed save in the leave dialog stays with the draft', async () => {
    const { server } = await open();
    await select('!discord');
    const name = screen.getByLabelText<HTMLInputElement>('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'so');
    await select('!so');
    const dialog = within(await screen.findByRole('dialog', { name: 'Save your changes?' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.update', {
        ok: false,
        reason: 'custom',
        error: { code: 'command-name-taken', name: 'so' },
        message: '!so already exists.',
      });
    });
    expect((await screen.findAllByText('!so already exists')).length).toBeGreaterThan(0);
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('so');
    expect(screen.getByRole('heading', { level: 2, name: '!discord' })).toBeTruthy();
  });
});

describe('UI review fixes', () => {
  const addNumber = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Add argument' }));
    await userEvent.selectOptions(screen.getByLabelText('Argument 1 type'), 'number');
  };

  it('choice words are tags: commas and spaces add words', async () => {
    await open();
    await select('!discord');
    await userEvent.click(screen.getByRole('button', { name: 'Add argument' }));
    await userEvent.selectOptions(screen.getByLabelText('Argument 1 type'), 'choice');
    const words = screen.getByLabelText('Argument 1 words');
    await userEvent.type(words, 'red, green blue ');
    expect(screen.getByText('Usage: !discord on|off|red|green|blue')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove on' }));
    expect(screen.getByText('Usage: !discord off|red|green|blue')).toBeTruthy();
  });

  it('min keeps a minus while typing and asks for a number otherwise', async () => {
    await open();
    await select('!discord');
    await addNumber();
    const min = screen.getByLabelText<HTMLInputElement>('Argument 1 min');
    await userEvent.type(min, '-');
    expect(min.value).toBe('-');
    expect(screen.queryByText('Enter a number')).toBeNull();
    await userEvent.type(min, '5');
    expect(min.value).toBe('-5');
    await userEvent.clear(min);
    await userEvent.type(min, 'abc');
    expect(min.value).toBe('abc');
    expect(screen.getByText('Enter a number')).toBeTruthy();
    expect(min.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  it('saving max before min leaves the editor clean after the refresh', async () => {
    const { server } = await open();
    await select('!discord');
    await addNumber();
    await userEvent.type(screen.getByLabelText('Argument 1 max'), '9');
    await userEvent.type(screen.getByLabelText('Argument 1 min'), '2');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('commands.update')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.update', { ok: true });
      server.emit('commands.changed', {});
    });
    await waitFor(() => {
      expect(server.calls('commands.commands')).toHaveLength(2);
    });
    // The server lists the argument's keys in its schema's order (min before max).
    act(() => {
      server.answer('commands.commands', [
        own({
          id: 'c-discord',
          name: 'discord',
          args: [{ name: 'arg1', type: 'number', required: true, min: 2, max: 9 }],
          response: { kind: 'text', template: 'Join {vars.deaths}' },
        }),
        ...LIST.slice(1),
      ]);
    });
    await waitFor(() => {
      expect(screen.queryByText('Unsaved changes')).toBeNull();
    });
  });

  it('a cleared cooldown stays empty, and too large a value is refused instead of cut', async () => {
    await open();
    await select('!discord');
    const cooldown = screen.getByLabelText<HTMLInputElement>('Cooldown');
    await userEvent.clear(cooldown);
    expect(cooldown.value).toBe('');
    await userEvent.type(cooldown, '100000');
    expect(cooldown.value).toBe('100000');
    expect(screen.getByText('Enter at most 86400')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  it('a new argument after an optional one starts optional', async () => {
    await open();
    await select('!discord');
    await userEvent.click(screen.getByRole('button', { name: 'Add argument' }));
    await userEvent.click(screen.getByLabelText('Argument 1 required'));
    await userEvent.click(screen.getByRole('button', { name: 'Add argument' }));
    expect(screen.getByLabelText<HTMLInputElement>('Argument 2 required').checked).toBe(false);
    expect(screen.queryByText('Make it optional: it comes after an optional argument')).toBeNull();
  });

  it('an invalid alias is named in the error, and a space ends an alias', async () => {
    await open();
    await select('!so');
    await userEvent.type(screen.getByLabelText('Aliases'), 'bar baz a-b,');
    expect(screen.getByRole('button', { name: 'Remove !bar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove !baz' })).toBeTruthy();
    expect(
      screen.getAllByText('!a-b: use letters, digits and _ (at most 30)').length,
    ).toBeGreaterThan(0);
  });

  it('deleting says what happens and confirms with a toast', async () => {
    const { server } = await open();
    await select('!discord');
    await userEvent.click(screen.getByRole('button', { name: 'More actions for !discord' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Delete !discord?' }));
    expect(dialog.getByText("Viewers can no longer use it. This can't be undone.")).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(server.calls('commands.remove')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.remove', { ok: true });
    });
    expect(await screen.findByText('Deleted !discord')).toBeTruthy();
    // The focus lands on the command shown next, not on the page.
    await waitFor(() => {
      expect(document.activeElement?.tagName).toBe('H2');
    });
  });

  it('creating confirms with a toast', async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'New command' }));
    const dialog = await screen.findByRole('dialog', { name: 'New command' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'hydrate{Enter}');
    await waitFor(() => {
      expect(server.calls('commands.create')).toHaveLength(1);
    });
    act(() => {
      server.answer('commands.create', { ok: true, id: 'c-new' });
    });
    expect(await screen.findByText('Created !hydrate')).toBeTruthy();
  });

  it('the mods note says only the owner can change it', async () => {
    await open({ user: mod, modsMayEdit: false });
    await userEvent.click(screen.getByRole('button', { name: 'About editing commands' }));
    expect(await screen.findByText(/Only the owner can change this, under/)).toBeTruthy();
  });

  it("a message line's Save stays off until the text changes", async () => {
    await openMessages();
    await userEvent.click(message('Too small'));
    const box = await screen.findByRole('textbox', { name: 'Too small' });
    const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(save().disabled).toBe(true);
    await userEvent.type(box, '!');
    expect(save().disabled).toBe(false);
  });

  it('a whole subcommand row selects it', async () => {
    await open();
    await select('!points');
    await userEvent.click(card('Subcommands').getByText('Mods and up'));
    expect(screen.getByRole('heading', { level: 3, name: '!points add' })).toBeTruthy();
    expect(
      card('Subcommands')
        .getByRole('button', { name: '!points add @user <amount>' })
        .getAttribute('aria-current'),
    ).toBe('true');
  });

  it('a plugin command without subcommands titles its rules section Rules', async () => {
    await open();
    await select('!top');
    expect(screen.getByRole('heading', { level: 3, name: 'Rules' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 3, name: '!top' })).toBeNull();
  });
});

describe('list groups', () => {
  it('the built-in !commands has its own group after your commands', async () => {
    await open();
    const headings = list()
      .getAllByRole('heading')
      .map((heading) => heading.textContent);
    expect(headings.slice(0, 3)).toEqual(['Your commands', 'Built-in', 'Currency']);
    const builtIn = screen.getByRole('heading', { name: 'Built-in' }).parentElement;
    if (builtIn === null) throw new Error('no group');
    expect(within(builtIn).getByRole('button', { name: /^!commands/ })).toBeTruthy();
    const yours = screen.getByRole('heading', { name: 'Your commands' }).parentElement;
    if (yours === null) throw new Error('no group');
    expect(within(yours).queryByRole('button', { name: /^!commands/ })).toBeNull();
  });
});

describe('number boxes', () => {
  it('ArrowUp and ArrowDown step by 1', async () => {
    await open();
    await select('!discord');
    const cooldown = screen.getByLabelText<HTMLInputElement>('Cooldown');
    await userEvent.click(cooldown);
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}{ArrowDown}');
    expect(cooldown.value).toBe('2');
    // Text that isn't a number stays as typed.
    await userEvent.clear(cooldown);
    await userEvent.type(cooldown, 'abc{ArrowUp}');
    expect(cooldown.value).toBe('abc');
  });
});
