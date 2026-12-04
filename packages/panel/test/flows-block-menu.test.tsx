import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import type { Block } from '@petalbot/flows';
import { flow, hugs, step, text, value, fixed } from './flows-fixtures.ts';
import {
  canvas,
  draftBlocks,
  editFlow,
  line,
  openMenu,
  selectBlock,
  viewFlow,
} from './flows-helpers.tsx';
import { modUser } from './harness.tsx';

afterEach(() => {
  localStorage.clear();
});

const reply = step('rep1', 'chat.reply', { text: text('Hi') });
const timeout = step('tmo1', 'chat.timeout', { viewer: value('user'), seconds: fixed(60) });
const first = step('snd1', 'chat.send', { text: text('a') }, { name: 'First' });
const second = step('snd2', 'chat.send', { text: text('b') }, { name: 'Second' });
const ifBlock: Block = {
  id: 'if01',
  name: 'If',
  type: 'if',
  condition: { match: 'all', not: false, items: [] },
  then: [],
  else: [],
  onFailure: { mode: 'stop' },
};
const addHug: Block = {
  id: 'add1',
  name: 'Give a hug',
  type: 'addVariable',
  variable: hugs.id,
  viewer: value('user'),
  amount: fixed(1),
};
const hugRow = { ...hugs, usedBy: [], usedByPlugins: [], modsMayUse: true };

it('renames a step in place; Escape goes back, empty keeps the name', async () => {
  await editFlow(flow({ blocks: [reply] }));
  await selectBlock('Reply in chat');
  await openMenu('Reply in chat');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Rename...' }));
  const name = within(canvas()).getByRole('textbox', { name: 'Step name' });
  await userEvent.clear(name);
  await userEvent.type(name, 'Say thanks{Enter}');
  expect(draftBlocks()[0]?.name).toBe('Say thanks');
  expect(within(canvas()).queryByRole('textbox', { name: 'Step name' })).toBeNull();

  await openMenu('Say thanks');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Rename...' }));
  await userEvent.type(within(canvas()).getByRole('textbox', { name: 'Step name' }), ' later');
  await userEvent.keyboard('{Escape}');
  expect(draftBlocks()[0]?.name).toBe('Say thanks');

  await openMenu('Say thanks');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Rename...' }));
  await userEvent.clear(within(canvas()).getByRole('textbox', { name: 'Step name' }));
  await userEvent.keyboard('{Enter}');
  expect(draftBlocks()[0]?.name).toBe('Say thanks');
});

it('offers hidden settings under More settings and opens the picked one', async () => {
  await editFlow(flow({ blocks: [timeout] }));
  await selectBlock('Time out viewer');
  await openMenu('Time out viewer');
  await userEvent.click(screen.getByRole('menuitem', { name: 'More settings' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Reason' }));
  expect(within(canvas()).getByRole('group', { name: 'Reason' })).toBeTruthy();
});

it('sets failure handling and retry from the menu, and the tag opens it again', async () => {
  await editFlow(flow({ blocks: [step('snd1', 'chat.send', { text: text('hi') })] }));
  await selectBlock('Send chat message');
  await openMenu('Send chat message');
  await userEvent.click(screen.getByRole('menuitem', { name: 'If this fails...' }));
  const popover = await screen.findByRole('dialog', { name: 'If this fails' });
  await userEvent.selectOptions(
    within(popover).getByRole('combobox', { name: 'If this fails' }),
    'handle',
  );
  await userEvent.selectOptions(within(popover).getByRole('combobox', { name: 'Retry' }), '2');
  expect(draftBlocks()[0]).toMatchObject({
    onFailure: { mode: 'handle', blocks: [] },
    retry: { times: 2 },
  });
  expect(screen.getByRole('button', { name: 'Add step to If this fails' })).toBeTruthy();
  await userEvent.keyboard('{Escape}');
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'If this fails' })).toBeNull();
  });
  await userEvent.click(screen.getByRole('button', { name: /retry 2x/ }));
  expect(await screen.findByRole('dialog', { name: 'If this fails' })).toBeTruthy();
});

it("words an If's failure as unreadable checks", async () => {
  await editFlow(flow({ blocks: [ifBlock] }));
  await selectBlock('If');
  await openMenu('If');
  await userEvent.click(screen.getByRole('menuitem', { name: "If a check can't be read..." }));
  const popover = await screen.findByRole('dialog', { name: "If a check can't be read" });
  expect(within(popover).getByRole('combobox', { name: "If a check can't be read" })).toBeTruthy();
});

it('moves blocks, keeps them selected, and says why the ends are disabled', async () => {
  await editFlow(flow({ blocks: [first, second] }));
  await selectBlock('Second');
  await openMenu('Second');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Move up' }));
  expect(draftBlocks().map((b) => b.name)).toEqual(['Second', 'First']);
  expect(
    within(canvas())
      .getByRole('button', { name: /^Second/ })
      .getAttribute('aria-pressed'),
  ).toBe('true');
  await openMenu('Second');
  expect(screen.getByRole('menuitem', { name: /Move up/ }).getAttribute('aria-disabled')).toBe(
    'true',
  );
});

it('removes a plain block at once and asks for one holding steps', async () => {
  await editFlow(flow({ blocks: [first, { ...ifBlock, then: [second] }] }));
  await selectBlock('First');
  await openMenu('First');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
  expect(draftBlocks().map((b) => b.name)).toEqual(['If']);
  await selectBlock('If');
  await openMenu('If');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
  const dialog = await screen.findByRole('dialog', { name: /^Remove / });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
  expect(draftBlocks()).toEqual([]);
});

it('closes the open line when its block is removed', async () => {
  await editFlow(flow({ blocks: [{ ...ifBlock, then: [reply] }] }));
  await userEvent.click(line('Text'));
  expect(within(canvas()).getByRole('group', { name: 'Text' })).toBeTruthy();
  await selectBlock('If');
  await openMenu('If');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
  const dialog = await screen.findByRole('dialog', { name: /^Remove / });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
  expect(within(canvas()).queryByRole('group', { name: 'Text' })).toBeNull();
  expect(within(canvas()).queryByRole('button', { pressed: true })).toBeNull();
});

it('offers New variable... only with Edit variables', async () => {
  await editFlow(flow({ blocks: [addHug] }), {
    user: modUser,
    permissions: { 'core.editFlows': true, 'core.editVariables': false },
    variables: [hugRow],
  });
  await userEvent.click(line('Variable'));
  const select = within(canvas()).getByRole<HTMLSelectElement>('combobox', { name: 'Variable' });
  expect([...select.options].map((o) => o.textContent)).not.toContain('New variable...');
});

it('gives mods without Edit flows no menu', async () => {
  await viewFlow(flow({ blocks: [reply] }), {
    user: modUser,
    permissions: { 'core.editFlows': false },
  });
  await selectBlock('Reply in chat');
  expect(screen.queryByRole('button', { name: /More actions for/ })).toBeNull();
});
