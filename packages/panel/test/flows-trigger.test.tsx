import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import type { Block } from '@petalbot/flows';
import { readDraft } from '../src/flows/draft.ts';
import {
  FLOW_ID,
  SUBFLOW_ID,
  fixed,
  flow,
  raids,
  step,
  subflow,
  text,
  value,
} from './flows-fixtures.ts';
import {
  addFrom,
  canvas,
  editFlow,
  line,
  openMenu,
  retryable,
  selectBlock,
} from './flows-helpers.tsx';
import { typeInPillField } from './pill-field.ts';

afterEach(() => {
  localStorage.clear();
});

const inCanvas = () => within(canvas());
const draft = (id = FLOW_ID) => readDraft(id)?.flow;

async function pick(menuName: string, label: string) {
  const menu = await screen.findByRole('dialog', { name: menuName });
  await userEvent.click(within(menu).getByRole('option', { name: label }));
}

it('creates a filter value from the trigger dropdown', async () => {
  const item = {
    type: { kind: 'text', choice: 'x.items', create: { rpc: 'x.create', label: 'item' } },
    optional: false,
    label: 'Item',
  } as const;
  const withCreate = {
    ...retryable,
    triggers: [
      ...retryable.triggers,
      {
        id: 'x.used',
        plugin: 'x',
        member: 'used',
        major: 1,
        label: 'Item used',
        root: 'used',
        payload: { kind: 'object', fields: { item } },
        hasUser: false,
        hasConnection: false,
        filter: { item },
      },
    ],
    plugins: [...retryable.plugins, { id: 'x', name: 'X', version: '1.0.0', running: true }],
  };
  const harness = await editFlow(
    flow({ triggers: [{ type: 'event', event: 'x.used', major: 1, filter: {} }] }),
    { routes: { 'GET /api/flows/catalog': () => withCreate } },
  );
  await selectBlock('Item used');
  await openMenu('Item used');
  await userEvent.click(screen.getByRole('menuitem', { name: 'More settings' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: /Item/ }));
  await userEvent.selectOptions(
    within(inCanvas().getByRole('group', { name: 'Item is' })).getByRole('combobox'),
    '+ New item...',
  );
  const dialog = await screen.findByRole('dialog', { name: 'New item' });
  await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'hydrate');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
  await waitFor(() => {
    expect(harness.socket.ofType('rpc').some((m) => m.name === 'x.create')).toBe(true);
  });
  act(() => {
    harness.socket.answer('rpc', { ok: true, value: 'c1' }, (m) => m.name === 'x.create');
  });
  await waitFor(() => {
    expect(draft()?.triggers[0]).toMatchObject({ filter: { item: 'c1' } });
  });
});

it('hides Any filters under More settings and opens one', async () => {
  await editFlow(
    flow({ triggers: [{ type: 'event', event: 'counter.changed', major: 1, filter: {} }] }),
  );
  expect(inCanvas().queryByRole('button', { name: /^Counter:/ })).toBeNull();
  await selectBlock('Counter changed');
  await openMenu('Counter changed');
  await userEvent.click(screen.getByRole('menuitem', { name: 'More settings' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: /Counter/ }));
  expect(inCanvas().getByRole('group', { name: 'Counter is' })).toBeTruthy();
});

it('turns One run at a time on from the menu and shows its tag', async () => {
  await editFlow(flow());
  await selectBlock('Chat message');
  await openMenu('Chat message');
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'One run at a time' }));
  expect(draft()?.oneAtATime).toBe(true);
  expect(inCanvas().getByText('one run at a time')).toBeTruthy();
});

it('changes the trigger from the menu and reports what no longer fits', async () => {
  await editFlow(flow({ blocks: [step('rep1', 'chat.reply', { text: text('hi') })] }));
  await selectBlock('Chat message');
  await openMenu('Chat message');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Change trigger...' }));
  await pick('Starts when', 'Raid');
  expect(draft()?.triggers[0]).toEqual({
    type: 'event',
    event: 'stream.raid',
    major: 2,
    filter: {},
  });
  const reply = inCanvas()
    .getByRole('button', { name: /^Reply in chat/ })
    .closest('[data-block]');
  expect(reply?.querySelector('[data-severity="error"]')).not.toBeNull();
});

it('offers Add trigger without triggers the flow has, and removes one', async () => {
  await editFlow(flow());
  await selectBlock('Chat message');
  await openMenu('Chat message');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Add trigger...' }));
  const menu = await screen.findByRole('dialog', { name: 'Add trigger' });
  expect(within(menu).queryByRole('option', { name: 'Chat message' })).toBeNull();
  await userEvent.click(within(menu).getByRole('option', { name: 'Raid' }));
  expect(draft()?.triggers).toHaveLength(2);
  expect(inCanvas().getByRole('button', { name: /^Chat message, or Raid/ })).toBeTruthy();
  await userEvent.click(inCanvas().getByRole('button', { name: 'Trigger 2: Raid' }));
  await userEvent.click(inCanvas().getByRole('button', { name: 'More actions for Raid' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
  // Back to the stored flow: the draft is no longer stored.
  expect(readDraft(FLOW_ID)).toBeUndefined();
  expect(inCanvas().getByRole('button', { name: 'Chat message' })).toBeTruthy();
});

it('keeps checks on trigger.entry pointing at the same trigger after a removal', async () => {
  const entry = (n: number) => ({
    left: value('trigger.entry'),
    op: 'equals' as const,
    right: fixed(n),
    not: false,
  });
  await editFlow(
    flow({
      triggers: [
        { type: 'event', event: 'chat.message', major: 4, filter: {} },
        { type: 'event', event: 'stream.raid', major: 2, filter: {} },
        { type: 'event', event: 'stream.follow', major: 2, filter: {} },
      ],
      blocks: [
        {
          id: 'if01',
          name: 'If',
          type: 'if',
          condition: { match: 'any', not: false, items: [entry(3)] },
          then: [],
          else: [],
          onFailure: { mode: 'stop' },
        },
      ],
    }),
  );
  await userEvent.click(inCanvas().getByRole('button', { name: 'Trigger 2: Raid' }));
  await userEvent.click(inCanvas().getByRole('button', { name: 'More actions for Raid' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
  const block = draft()?.blocks[0] as Extract<Block, { type: 'if' }>;
  expect(block.condition.items).toEqual([entry(2)]);
});

it('edits Only when on the trigger', async () => {
  await editFlow(flow());
  await selectBlock('Chat message');
  await openMenu('Chat message');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Add Only when' }));
  const row = inCanvas().getByRole('group', { name: 'Check 1' });
  await userEvent.click(within(row).getByRole('button', { name: 'Check 1: choose a value' }));
  const picker = await screen.findByRole('dialog', { name: 'Values' });
  expect(within(picker).queryByRole('group', { name: 'Stream' })).toBeNull();
  expect(within(picker).queryByRole('group', { name: 'Earlier Steps' })).toBeNull();
  await userEvent.click(within(picker).getByRole('option', { name: 'Text' }));
  await userEvent.selectOptions(
    within(row).getByRole('combobox', { name: 'Operator' }),
    'contains',
  );
  typeInPillField(within(row).getByRole('textbox', { name: 'Compare with' }), '!hi');
  await waitFor(() => {
    const trigger = draft()?.triggers[0];
    expect(trigger?.type === 'event' && trigger.onlyWhen).toEqual({
      match: 'all',
      not: false,
      items: [
        {
          left: { kind: 'value', expr: 'message.text', ifMissing: 'stop' },
          op: 'contains',
          right: { kind: 'text', template: '!hi' },
          not: false,
        },
      ],
    });
  });
});

it("keeps a variable trigger's Only when when its variable changes", async () => {
  const onlyWhen = {
    match: 'all' as const,
    not: false,
    items: [
      {
        left: { kind: 'value' as const, expr: 'change.value', ifMissing: 'stop' as const },
        op: 'atLeast' as const,
        right: { kind: 'fixed' as const, value: 10 },
        not: false,
      },
    ],
  };
  const other = { ...raids, id: '01JEEEEEEEEEEEEEEEEEEEEEEE', name: 'wins' };
  await editFlow(flow({ triggers: [{ type: 'variable', variable: raids.id, onlyWhen }] }), {
    variables: [
      { ...raids, usedBy: [], usedByPlugins: [], modsMayUse: true },
      { ...other, usedBy: [], usedByPlugins: [], modsMayUse: true },
    ],
  });
  await userEvent.click(line('Variable'));
  await userEvent.selectOptions(inCanvas().getByRole('combobox', { name: 'Variable' }), other.id);
  expect(draft()?.triggers[0]).toMatchObject({ type: 'variable', variable: other.id, onlyWhen });
});

it('schedule minutes keep typed text that is not a number', async () => {
  await editFlow(flow({ triggers: [{ type: 'schedule', everyMinutes: 5, onlyWhileLive: false }] }));
  await userEvent.click(line('Every \\(minutes\\)'));
  const minutes = inCanvas().getByRole<HTMLInputElement>('textbox', { name: 'Every (minutes)' });
  expect(minutes.value).toBe('5');
  await userEvent.clear(minutes);
  await userEvent.type(minutes, '10{Enter}');
  expect(draft()?.triggers[0]).toMatchObject({ everyMinutes: 10 });
  await userEvent.type(minutes, 'a');
  await userEvent.tab();
  expect(minutes.value).toBe('10a');
  expect(minutes.getAttribute('aria-invalid')).toBe('true');
  expect(draft()?.triggers[0]).toMatchObject({ everyMinutes: 10 });
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
});

it('schedule minutes out of range', async () => {
  await editFlow(flow({ triggers: [{ type: 'schedule', everyMinutes: 5, onlyWhileLive: false }] }));
  await userEvent.click(line('Every \\(minutes\\)'));
  const minutes = inCanvas().getByRole('textbox', { name: 'Every (minutes)' });
  await userEvent.clear(minutes);
  await userEvent.type(minutes, '0');
  await userEvent.tab();
  expect(minutes.getAttribute('aria-invalid')).toBe('true');
  expect(draft()?.triggers[0] ?? { everyMinutes: 5 }).toMatchObject({ everyMinutes: 5 });
});

it('edits subflow inputs and outputs as lines', async () => {
  await editFlow(subflow({ inputs: [{ name: 'who', type: 'text' }] }));
  await userEvent.click(line('who'));
  const input = inCanvas().getByRole('group', { name: 'Input 1' });
  const name = within(input).getByRole('textbox', { name: 'Input 1 name' });
  await userEvent.clear(name);
  await userEvent.type(name, '1x');
  expect(name.getAttribute('aria-invalid')).toBe('true');
  await userEvent.clear(name);
  await userEvent.type(name, 'amount');
  await userEvent.selectOptions(
    within(input).getByRole('combobox', { name: 'Input 1 type' }),
    'number',
  );
  expect(draft(SUBFLOW_ID)?.inputs).toEqual([{ name: 'amount', type: 'number' }]);
  await addFrom('the flow', 'Send chat message');
  await userEvent.click(line('Text'));
  await userEvent.click(
    within(inCanvas().getByRole('group', { name: 'Text' })).getByRole('button', {
      name: 'Insert value',
    }),
  );
  const picker = await screen.findByRole('dialog', { name: 'Values' });
  const inputs = within(picker).getByRole('group', { name: 'Inputs' });
  expect(within(inputs).getByRole('option', { name: 'Amount' })).toBeTruthy();
  await selectBlock('Inputs');
  await openMenu('Inputs');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Add output' }));
  expect(inCanvas().getByRole('group', { name: 'Output 1' })).toBeTruthy();
  expect(draft(SUBFLOW_ID)?.outputs).toEqual([{ name: 'output1', type: 'text' }]);
});
