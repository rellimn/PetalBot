import { fireEvent, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { readDraft } from '../src/flows/draft.ts';
import { FLOW_ID, fixed, flow, step, text, value } from './flows-fixtures.ts';
import { addFrom, canvas, draftBlocks, editFlow, line, viewFlow } from './flows-helpers.tsx';
import { typeInPillField } from './pill-field.ts';

afterEach(() => {
  localStorage.clear();
});

const reply = step('rep1', 'chat.reply', { text: text('Hi') });
const timeout = step('tmo1', 'chat.timeout', { viewer: value('user'), seconds: fixed(60) });
const timeoutWithReason = step('tmo1', 'chat.timeout', {
  viewer: value('user'),
  seconds: fixed(60),
  reason: text('spam'),
});

it('opens a line in place and closes it with Escape, keeping the edit', async () => {
  await editFlow(flow({ blocks: [reply] }));
  await userEvent.click(line('Text'));
  const field = within(canvas()).getByRole('group', { name: 'Text' });
  typeInPillField(within(field).getByRole('textbox', { name: 'Text' }), ' there');
  await userEvent.keyboard('{Escape}');
  expect(within(canvas()).queryByRole('group', { name: 'Text' })).toBeNull();
  expect(document.activeElement).toBe(line('Text'));
  expect(JSON.stringify(readDraft(FLOW_ID)?.flow)).toContain(' there');
});

it('keeps one line open at a time', async () => {
  await editFlow(flow({ blocks: [timeoutWithReason] }));
  await userEvent.click(line('Seconds'));
  await userEvent.click(line('Reason'));
  expect(within(canvas()).queryByRole('group', { name: 'Seconds' })).toBeNull();
  expect(within(canvas()).getByRole('group', { name: 'Reason' })).toBeTruthy();
});

it('keeps the line open while its value popover is used', async () => {
  await editFlow(flow({ blocks: [timeout] }));
  await userEvent.click(line('Viewer'));
  const field = within(canvas()).getByRole('group', { name: 'Viewer' });
  await userEvent.click(within(field).getByRole('button', { name: /^Viewer: / }));
  const popover = await screen.findByRole('dialog');
  await userEvent.click(popover);
  expect(within(canvas()).getByRole('group', { name: 'Viewer' })).toBeTruthy();
});

it('keeps focus in a text while typing', async () => {
  await editFlow(flow({ blocks: [reply] }));
  await userEvent.click(line('Text'));
  const box = within(within(canvas()).getByRole('group', { name: 'Text' })).getByRole('textbox', {
    name: 'Text',
  });
  box.focus();
  typeInPillField(box, '!');
  typeInPillField(box, '!');
  expect(box.isConnected).toBe(true);
  expect(box.contains(document.activeElement) || document.activeElement === box).toBe(true);
});

it('keeps a line with a number error open until Escape puts the number back', async () => {
  await editFlow(flow({ blocks: [timeout] }));
  await userEvent.click(line('Seconds'));
  const box = within(canvas()).getByRole('textbox', { name: 'Seconds' });
  await userEvent.clear(box);
  await userEvent.type(box, '1.5');
  await userEvent.click(document.body);
  expect(within(canvas()).getByRole('group', { name: 'Seconds' })).toBeTruthy();
  await userEvent.keyboard('{Escape}');
  expect(within(canvas()).queryByRole('group', { name: 'Seconds' })).toBeNull();
  expect(line('Seconds').textContent).toContain('60');
});

it('writes a valid number when a click outside closes its line', async () => {
  await editFlow(flow({ blocks: [timeout] }));
  await userEvent.click(line('Seconds'));
  const box = within(canvas()).getByRole('textbox', { name: 'Seconds' });
  await userEvent.clear(box);
  await userEvent.type(box, '90');
  await userEvent.click(document.body);
  expect(within(canvas()).queryByRole('group', { name: 'Seconds' })).toBeNull();
  expect(draftBlocks()[0]).toMatchObject({ settings: { seconds: fixed(90) } });
});

it('opens the clicked line when a click starts edit mode', async () => {
  await viewFlow(flow({ blocks: [reply] }));
  await userEvent.click(line('Text'));
  expect(await within(canvas()).findByRole('group', { name: 'Text' })).toBeTruthy();
});

it('opens nothing when a stored draft no longer has the clicked block', async () => {
  localStorage.setItem(
    `petalbot.flow-draft.${FLOW_ID}`,
    JSON.stringify({ base: 1000, flow: flow({ name: 'Draft', blocks: [] }) }),
  );
  await viewFlow(flow({ blocks: [reply] }));
  await userEvent.click(line('Text'));
  await screen.findByRole('textbox', { name: 'Flow name' });
  expect(within(canvas()).queryByRole('group', { name: 'Text' })).toBeNull();
  expect(screen.queryByRole('button', { pressed: true })).toBeNull();
});

it('resets an optional input to its default and folds it away', async () => {
  await editFlow(flow({ blocks: [timeoutWithReason] }));
  await userEvent.click(line('Reason'));
  await userEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
  expect(screen.queryByRole('button', { name: /^Reason:/ })).toBeNull();
  expect(draftBlocks()[0]).toMatchObject({
    settings: { viewer: value('user'), seconds: fixed(60) },
  });
});

it('moves through a block with the arrow keys and opens a line with Enter', async () => {
  await editFlow(flow({ blocks: [timeoutWithReason] }));
  const name = screen.getByRole('button', { name: /^Time out/ });
  name.focus();
  await userEvent.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(line('Viewer'));
  expect(line('Seconds').tabIndex).toBe(-1);
  expect(name.tabIndex).toBe(-1);
  await userEvent.keyboard('{ArrowDown}{Enter}');
  expect(within(canvas()).getByRole('group', { name: 'Seconds' })).toBeTruthy();
});

it('selects and opens the first line of an added step', async () => {
  await editFlow(flow());
  await addFrom('the flow', 'Send chat message');
  expect(within(canvas()).getByRole('group', { name: 'Text' })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /^Send chat message/ }).getAttribute('aria-pressed'),
  ).toBe('true');
});

it('selects nothing at first', async () => {
  await editFlow(flow({ blocks: [reply] }));
  expect(screen.queryByRole('button', { pressed: true })).toBeNull();
});

it('stays open when a press inside it ends outside (a menu opened from the line)', async () => {
  await editFlow(flow({ blocks: [reply] }));
  await userEvent.click(line('Text'));
  const field = within(canvas()).getByRole('group', { name: 'Text' });
  fireEvent.pointerDown(within(field).getByRole('textbox', { name: 'Text' }));
  fireEvent.click(document.body);
  expect(within(canvas()).getByRole('group', { name: 'Text' })).toBeTruthy();
  fireEvent.pointerDown(document.body);
  fireEvent.click(document.body);
  expect(within(canvas()).queryByRole('group', { name: 'Text' })).toBeNull();
});
