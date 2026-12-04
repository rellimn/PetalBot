import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import type { Block, Check, Condition } from '@petalbot/flows';
import { fixed, flow, text, value } from './flows-fixtures.ts';
import { canvas, draftBlocks, editFlow, selectBlock } from './flows-helpers.tsx';
import { typeInPillField } from './pill-field.ts';

afterEach(() => {
  localStorage.clear();
});

type IfBlock = Extract<Block, { type: 'if' }>;

const ifWith = (condition: Condition): IfBlock => ({
  id: 'if01',
  name: 'If',
  type: 'if',
  condition,
  then: [],
  else: [],
  onFailure: { mode: 'stop' },
});
const check = (expr: string): Check => ({ left: value(expr), op: 'isSet', not: false });
const all = (...items: (Check | Condition)[]): Condition => ({ match: 'all', not: false, items });
const any = (...items: (Check | Condition)[]): Condition => ({ match: 'any', not: false, items });
const ifBlock = ifWith(all());
const condition = () => (draftBlocks()[0] as IfBlock).condition;
const inCanvas = () => within(canvas());
const checkLine = (text: RegExp) => inCanvas().getByRole('button', { name: text });

it('edits If checks on the block', async () => {
  await editFlow(flow({ blocks: [ifBlock] }));
  await selectBlock('If');
  await userEvent.click(
    within(inCanvas().getByRole('group', { name: 'Match' })).getByRole('button', { name: 'any' }),
  );
  await userEvent.click(inCanvas().getByRole('button', { name: 'Add check' }));
  const row = inCanvas().getByRole('group', { name: 'Check 1' });
  await userEvent.click(within(row).getByRole('button', { name: 'Check 1: choose a value' }));
  await userEvent.click(
    within(await screen.findByRole('dialog', { name: 'Values' })).getByRole('option', {
      name: 'Text',
    }),
  );
  await userEvent.selectOptions(
    within(row).getByRole('combobox', { name: 'Operator' }),
    'startsWith',
  );
  typeInPillField(within(row).getByRole('textbox', { name: 'Compare with' }), '!so');
  await waitFor(() => {
    expect(condition()).toEqual({
      match: 'any',
      not: false,
      items: [
        {
          left: { kind: 'value', expr: 'message.text', ifMissing: 'stop' },
          op: 'startsWith',
          right: { kind: 'text', template: '!so' },
          not: false,
        },
      ],
    });
  });
});

it('opens a check of a group by its path and turns a check into a group', async () => {
  await editFlow(
    flow({ blocks: [ifWith(all(check('message.text'), any(check('user'), check('raid'))))] }),
  );
  await selectBlock('If');
  await userEvent.click(checkLine(/^raid is set/));
  const row = inCanvas().getByRole('group', { name: 'Check 2.2' });
  await userEvent.click(within(row).getByRole('button', { name: 'More actions for Check 2.2' }));
  expect(screen.queryByRole('menuitem', { name: 'Turn into group' })).toBeNull();
  await userEvent.keyboard('{Escape}');
  await userEvent.click(checkLine(/^Chat message > Text/));
  await userEvent.click(
    within(inCanvas().getByRole('group', { name: 'Check 1' })).getByRole('button', {
      name: 'More actions for Check 1',
    }),
  );
  await userEvent.click(screen.getByRole('menuitem', { name: 'Turn into group' }));
  expect(condition().items[0]).toEqual(all(check('message.text')));
});

it('toggles Not from the check menu', async () => {
  await editFlow(flow({ blocks: [ifWith(all(check('message.text')))] }));
  await selectBlock('If');
  await userEvent.click(checkLine(/^Chat message > Text/));
  await userEvent.click(inCanvas().getByRole('button', { name: 'More actions for Check 1' }));
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Not' }));
  expect(condition().items[0]).toMatchObject({ not: true });
  await userEvent.click(document.body);
  expect(checkLine(/^Chat message > Text/).textContent).toContain('not is set');
});

it('warns about groups inside groups and flattens them', async () => {
  await editFlow(flow({ blocks: [ifWith(all(any(check('message.text'), any(check('user')))))] }));
  await selectBlock('If');
  await userEvent.click(inCanvas().getByRole('button', { name: 'More actions for group 1' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Flatten' }));
  expect(condition()).toEqual(all(any(check('message.text'), check('user'))));
  await userEvent.click(inCanvas().getByRole('button', { name: 'More actions for group 1' }));
  expect(screen.queryByRole('menuitem', { name: 'Flatten' })).toBeNull();
});

it('offers Add group only at the top', async () => {
  await editFlow(flow({ blocks: [ifWith(all(any(check('message.text'))))] }));
  await selectBlock('If');
  expect(inCanvas().getAllByRole('button', { name: 'Add group' })).toHaveLength(1);
  expect(inCanvas().getAllByRole('button', { name: 'Add check' })).toHaveLength(2);
});

it('reads time checks as before/after in the instance zone', async () => {
  const timed = ifWith(
    all({
      left: value('now'),
      op: 'lessThan',
      right: fixed(Date.UTC(2026, 9, 30, 17, 0)),
      not: false,
    }),
  );
  await editFlow(flow({ blocks: [timed] }), {
    routes: { 'GET /api/admin/settings': () => ({ timeZone: 'Europe/Berlin' }) },
  });
  await waitFor(() => {
    expect(checkLine(/is before/).textContent).toContain('18:00');
  });
  await userEvent.click(checkLine(/is before/));
  const row = inCanvas().getByRole('group', { name: 'Check 1' });
  const operator = within(row).getByRole<HTMLSelectElement>('combobox', { name: 'Operator' });
  expect([...operator.options].map((option) => option.text)).toContain('is after');
  const input = await waitFor(() => {
    const found = row.querySelector<HTMLInputElement>('input[type="datetime-local"]');
    if (found === null) throw new Error('no time input');
    return found;
  });
  fireEvent.change(input, { target: { value: '2026-10-31T09:15' } });
  await waitFor(() => {
    expect(condition().items[0]).toMatchObject({ right: fixed(Date.UTC(2026, 9, 31, 8, 15)) });
  });
});

it('keeps each check its own text after removing one', async () => {
  const equals = (word: string): Check => ({
    left: value('message.text'),
    op: 'equals',
    right: text(word),
    not: false,
  });
  await editFlow(flow({ blocks: [ifWith(any(equals('!so'), equals('!hug')))] }));
  await selectBlock('If');
  await userEvent.click(checkLine(/!so/));
  await userEvent.click(inCanvas().getByRole('button', { name: 'More actions for Check 1' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
  expect(condition().items).toEqual([equals('!hug')]);
  await userEvent.click(checkLine(/!hug/));
  const remaining = inCanvas().getByRole('group', { name: 'Check 1' });
  expect(within(remaining).getByRole('textbox', { name: 'Compare with' }).textContent).toBe('!hug');
});
