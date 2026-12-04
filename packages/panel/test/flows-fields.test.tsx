import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Block, Flow } from '@petalbot/flows';
import {
  FLOW_ID,
  catalog,
  fixed,
  flow,
  flowRoutes,
  server,
  step,
  text,
  value,
} from './flows-fixtures.ts';
import { sameValue } from '@petalbot/ui-sdk';
import { readDraft } from '../src/flows/draft.ts';
import { NumberErrorsProvider, numberCheck, useNumberField } from '../src/flows/numbers.ts';
import { renderApp } from './harness.tsx';

afterEach(() => {
  localStorage.clear();
});

async function editBlock(stored: Flow, blockName: string) {
  const harness = await renderApp({
    path: `/flows/${FLOW_ID}`,
    routes: {
      ...flowRoutes(server({ flows: [stored] })),
      'POST /api/flows/preview': () => ({ text: 'Hi TestViewer!', warnings: [], errors: [] }),
    },
  });
  await screen.findByRole('heading', { level: 1 });
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${blockName}`) }));
  const side = screen.getByRole('complementary', { name: 'Selected step' });
  return { harness, side };
}

const save = async (harness: Awaited<ReturnType<typeof editBlock>>['harness']) => {
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('button', { name: 'Edit' });
  const put = harness.requests.find((r) => r.method === 'PUT');
  return (put?.body as Flow).blocks;
};

const settingsOf = (blocks: readonly Block[]) =>
  (blocks[0] as Extract<Block, { type: 'step' }>).settings;

const openMore = async (side: HTMLElement) => {
  await userEvent.click(within(side).getByText('More options'));
};

const timeout = step('tmo1', 'chat.timeout', { seconds: fixed(60) });

describe('Flow value fields', () => {
  it('opens the picker when Value has nothing to bind', async () => {
    const { side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    const seconds = within(side).getByRole('group', { name: 'Seconds' });
    await userEvent.click(within(seconds).getByRole('button', { name: 'Value' }));
    expect(await screen.findByRole('dialog', { name: 'Values' })).toBeTruthy();
  });

  it('picks a value from the tree', async () => {
    const { harness, side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    await userEvent.click(
      within(side).getByRole('button', { name: 'Viewer: Chat message > User' }),
    );
    const popover = await screen.findByRole('dialog', { name: 'Chat message > User' });
    await userEvent.click(within(popover).getByRole('button', { name: 'Change value...' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'Reply to' }));
    await userEvent.click(within(picker).getByRole('option', { name: 'Reply to > User' }));
    expect(screen.queryByRole('dialog', { name: 'Values' })).toBeNull();
    expect(settingsOf(await save(harness)).viewer).toEqual({
      kind: 'value',
      expr: 'message.replyTo.user',
      ifMissing: 'stop',
    });
  });

  it("stores the shortcut for the trigger's user", async () => {
    const stored = flow({
      blocks: [
        step('tmo1', 'chat.timeout', {
          seconds: fixed(60),
          viewer: { kind: 'value', expr: 'message.replyTo.user', ifMissing: 'stop' },
        }),
      ],
    });
    const { harness, side } = await editBlock(stored, 'Time out');
    await userEvent.click(within(side).getByRole('button', { name: /^Viewer: / }));
    const popover = await screen.findByRole('dialog', { name: /Reply to > User$/ });
    await userEvent.click(within(popover).getByRole('button', { name: 'Change value...' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    const trigger = within(picker).getByRole('group', { name: 'Chat message' });
    await userEvent.click(within(trigger).getByRole('option', { name: 'User' }));
    expect(settingsOf(await save(harness)).viewer).toMatchObject({ expr: 'user' });
  });

  it('offers only fitting values', async () => {
    const { side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    await userEvent.click(
      within(side).getByRole('button', { name: 'Viewer: Chat message > User' }),
    );
    const popover = await screen.findByRole('dialog', { name: 'Chat message > User' });
    await userEvent.click(within(popover).getByRole('button', { name: 'Change value...' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    expect(within(picker).queryByRole('option', { name: 'Text' })).toBeNull();
    expect(within(picker).getByRole('option', { name: 'User' })).toBeTruthy();
    await userEvent.type(within(picker).getByRole('combobox', { name: 'Search values' }), 'reply');
    expect(within(picker).getByRole('option', { name: /^Reply to > User, / })).toBeTruthy();
  });

  it('shows a viewer chip with Stop the flow, and Leave empty only when optional', async () => {
    const { side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    await userEvent.click(
      within(side).getByRole('button', { name: 'Viewer: Chat message > User' }),
    );
    const popover = await screen.findByRole('dialog', { name: 'Chat message > User' });
    expect(within(popover).queryByRole('heading', { name: 'Show As' })).toBeNull();
    const options = within(popover)
      .getAllByRole<HTMLOptionElement>('option')
      .map((option) => option.value);
    expect(options).toEqual(['stop']);
    // Removing would only bind the default again: no Remove.
    expect(within(popover).queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('switches between fixed and value', async () => {
    const { harness, side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    const seconds = within(side).getByRole('group', { name: 'Seconds' });
    expect(within(seconds).getByRole<HTMLInputElement>('textbox', { name: 'Seconds' }).value).toBe(
      '60',
    );
    await userEvent.click(within(seconds).getByRole('button', { name: 'Value' }));
    await userEvent.keyboard('{Escape}');
    expect(within(seconds).getByRole('button', { name: 'Seconds: choose a value' })).toBeTruthy();
    await userEvent.click(within(seconds).getByRole('button', { name: 'Fixed' }));
    const input = within(seconds).getByRole('textbox', { name: 'Seconds' });
    await userEvent.clear(input);
    await userEvent.type(input, '30');
    expect(settingsOf(await save(harness)).seconds).toEqual({ kind: 'fixed', value: 30 });
  });

  it('binds a default value when switching to Value', async () => {
    const send = step('snd1', 'chat.timeout', {
      seconds: fixed(60),
      viewer: fixed(undefined),
    });
    const { harness, side } = await editBlock(flow({ blocks: [send] }), 'Time out');
    const seconds = within(side).getByRole('group', { name: 'Seconds' });
    await userEvent.click(within(seconds).getByRole('button', { name: 'Value' }));
    expect(settingsOf(await save(harness)).seconds).toBeUndefined();
  });

  it('inserts a value into a template', async () => {
    const reply = step('rep1', 'chat.reply', { text: text('Hi ') });
    const { harness, side } = await editBlock(flow({ blocks: [reply] }), 'Reply in chat');
    await userEvent.click(within(side).getByRole('button', { name: 'Insert value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'Text' }));
    await userEvent.keyboard('{Escape}');
    expect(settingsOf(await save(harness)).text).toEqual({
      kind: 'text',
      template: 'Hi {message.text}',
    });
  });

  it('keeps a one-value text that stops the flow, until it is set to leave empty', async () => {
    const reply = step('rep1', 'chat.reply', { text: value('user.displayName') });
    const { harness, side } = await editBlock(flow({ blocks: [reply] }), 'Reply in chat');
    const box = within(side).getByRole('textbox', { name: 'Text' });
    const pill = [...box.querySelectorAll('span')].find((span) =>
      span.textContent.endsWith('Display name'),
    );
    if (pill === undefined) throw new Error('no pill');
    await userEvent.click(pill);
    const popover = await screen.findByRole('dialog', { name: /Display name$/ });
    const ifMissing = within(popover).getByRole<HTMLSelectElement>('combobox', {
      name: 'If missing',
    });
    expect(ifMissing.value).toBe('stop');
    await userEvent.selectOptions(ifMissing, 'empty');
    await userEvent.selectOptions(ifMissing, 'stop');
    await userEvent.keyboard('{Escape}');
    // Back to the stored setting: nothing to save.
    expect(readDraft(FLOW_ID)).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    expect(harness.requests.some((r) => r.method === 'PUT')).toBe(false);
  });

  it('stores a template when a one-value text is set to leave empty', async () => {
    const reply = step('rep1', 'chat.reply', { text: value('user.displayName') });
    const { harness, side } = await editBlock(flow({ blocks: [reply] }), 'Reply in chat');
    const box = within(side).getByRole('textbox', { name: 'Text' });
    const pill = [...box.querySelectorAll('span')].find((span) =>
      span.textContent.endsWith('Display name'),
    );
    if (pill === undefined) throw new Error('no pill');
    await userEvent.click(pill);
    const popover = await screen.findByRole('dialog', { name: /Display name$/ });
    await userEvent.selectOptions(
      within(popover).getByRole('combobox', { name: 'If missing' }),
      'empty',
    );
    await userEvent.keyboard('{Escape}');
    expect(settingsOf(await save(harness)).text).toEqual(text('{user.displayName}'));
  });

  it('leaves a stored one-value text unchanged when nothing is edited', async () => {
    const reply = step('rep1', 'chat.reply', { text: value("user.login ?? 'x'") });
    const { harness } = await editBlock(flow({ blocks: [reply] }), 'Reply in chat');
    await userEvent.type(screen.getByRole('textbox', { name: 'Step name' }), 'x');
    expect(settingsOf(await save(harness)).text).toEqual(value("user.login ?? 'x'"));
  });

  it('previews a template', async () => {
    const reply = step('rep1', 'chat.reply', { text: text('Hi {user.displayName}!') });
    const { harness } = await editBlock(flow({ blocks: [reply] }), 'Reply in chat');
    expect(await screen.findByText('Preview: Hi TestViewer!', {}, { timeout: 2000 })).toBeTruthy();
    const posted = harness.requests.find((r) => r.path === '/api/flows/preview')?.body as {
      template: string;
      samples: { user: { displayName: string } };
    };
    expect(posted.template).toBe('Hi {user.displayName}!');
    expect(posted.samples.user.displayName).toBe('TestViewer');
  });

  it('refreshes the preview when flows or variables change', async () => {
    const reply = step('rep1', 'chat.reply', { text: text('Hi {user.displayName}!') });
    const { harness } = await editBlock(flow({ blocks: [reply] }), 'Reply in chat');
    await screen.findByText('Preview: Hi TestViewer!', {}, { timeout: 2000 });
    const previews = () => harness.requests.filter((r) => r.path === '/api/flows/preview').length;
    const before = previews();
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    await waitFor(() => {
      expect(previews()).toBeGreaterThan(before);
    });
  });

  it('folds niche inputs under More options', async () => {
    const remove = step('del1', 'chat.delete', { messageId: text('{message.id}') });
    const { harness, side } = await editBlock(flow({ blocks: [remove] }), 'Delete chat message');
    const more = within(side).getByText('More options').closest('details') as HTMLElement;
    expect((more as HTMLDetailsElement).open).toBe(false);
    expect(within(more).getByRole('group', { name: 'Target' })).toBeTruthy();
    await openMore(side);
    const target = within(more).getByRole('group', { name: 'Target' });
    await userEvent.click(within(target).getByRole('button', { name: 'Fixed' }));
    await userEvent.type(within(side).getByRole('textbox', { name: 'Target' }), 'twitch:other');
    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Flow' }).textContent).toContain(
        'Target: twitch:other',
      );
    });
    expect(settingsOf(await save(harness)).target).toEqual({
      kind: 'fixed',
      value: { connection: 'twitch:other' },
    });
  });
  it('lets an unset yes/no be set to no', async () => {
    const loud = {
      ...catalog,
      steps: catalog.steps.map((s) =>
        s.id === 'chat.send'
          ? {
              ...s,
              inputs: {
                ...s.inputs,
                loud: { type: { kind: 'yesno' as const }, optional: false, label: 'Loud' },
              },
            }
          : s,
      ),
    };
    const harness = await renderApp({
      path: `/flows/${FLOW_ID}`,
      routes: {
        ...flowRoutes(
          server({ flows: [flow({ blocks: [step('snd1', 'chat.send', { text: text('hi') })] })] }),
        ),
        'GET /api/flows/catalog': () => loud,
      },
    });
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: /^Send chat message/ }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    const select = within(side).getByRole<HTMLSelectElement>('combobox', { name: 'Loud' });
    expect(select.value).toBe('');
    await userEvent.selectOptions(select, 'no');
    expect(settingsOf(await save(harness)).loud).toEqual({ kind: 'fixed', value: false });
  });

  it('schedule minutes keep typed text that is not a number', async () => {
    const scheduled = flow({
      triggers: [{ type: 'schedule', everyMinutes: 5, onlyWhileLive: false }],
    });
    await renderApp({
      path: `/flows/${FLOW_ID}`,
      routes: flowRoutes(server({ flows: [scheduled] })),
    });
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: /^Every 5 min/ }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    const minutes = within(side).getByRole<HTMLInputElement>('textbox', {
      name: 'Every (minutes)',
    });
    expect(minutes.value).toBe('5');
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '10{Enter}');
    expect(readDraft(FLOW_ID)?.flow.triggers[0]).toMatchObject({ everyMinutes: 10 });
    await userEvent.type(minutes, 'a');
    await userEvent.tab();
    expect(minutes.value).toBe('10a');
    expect(within(side).getByText('Enter a number')).toBeTruthy();
    expect(minutes.getAttribute('aria-invalid')).toBe('true');
    expect(readDraft(FLOW_ID)?.flow.triggers[0]).toMatchObject({ everyMinutes: 10 });
    // Discard puts the stored number back.
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: /^Every 5 min/ }));
    expect(
      within(
        screen.getByRole('complementary', { name: 'Selected step' }),
      ).getByRole<HTMLInputElement>('textbox', { name: 'Every (minutes)' }).value,
    ).toBe('5');
  });

  it('flow Save waits while a number box shows an error', async () => {
    const scheduled = flow({
      triggers: [{ type: 'schedule', everyMinutes: 5, onlyWhileLive: false }],
    });
    await renderApp({
      path: `/flows/${FLOW_ID}`,
      routes: flowRoutes(server({ flows: [scheduled] })),
    });
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: /^Every 5 min/ }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    const minutes = within(side).getByRole('textbox', { name: 'Every (minutes)' });
    await userEvent.type(minutes, 'x');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toHaveProperty('disabled', true);
    expect(screen.getByText('Fix the number first')).toBeTruthy();
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '7');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
    expect(screen.queryByText('Fix the number first')).toBeNull();
  });

  it('schedule minutes out of range', async () => {
    const scheduled = flow({
      triggers: [{ type: 'schedule', everyMinutes: 5, onlyWhileLive: false }],
    });
    await renderApp({
      path: `/flows/${FLOW_ID}`,
      routes: flowRoutes(server({ flows: [scheduled] })),
    });
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: /^Every 5 min/ }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    const minutes = within(side).getByRole('textbox', { name: 'Every (minutes)' });
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '0');
    await userEvent.tab();
    expect(within(side).getByText('Use a number from 1 to 1440')).toBeTruthy();
    expect(readDraft(FLOW_ID)?.flow.triggers[0] ?? scheduled.triggers[0]).toMatchObject({
      everyMinutes: 5,
    });
  });

  it('fixed number setting with integer type rejects 1.5', async () => {
    const { side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    const seconds = within(side).getByRole('group', { name: 'Seconds' });
    const input = within(seconds).getByRole<HTMLInputElement>('textbox', { name: 'Seconds' });
    const before = input.value;
    await userEvent.clear(input);
    await userEvent.type(input, '1.5');
    await userEvent.tab();
    expect(input.value).toBe('1.5');
    expect(within(seconds).getByText('Use a whole number')).toBeTruthy();
    // Nothing half-typed (the 1 on the way to 1.5) reaches the draft.
    const stored = readDraft(FLOW_ID)?.flow.blocks[0];
    const value = stored === undefined ? undefined : settingsOf([stored]).seconds;
    expect(value === undefined || sameValue(value, { kind: 'fixed', value: Number(before) })).toBe(
      true,
    );
  });

  it('a number box writes once, when it is left', async () => {
    const scheduled = flow({
      triggers: [{ type: 'schedule', everyMinutes: 60, onlyWhileLive: false }],
    });
    await renderApp({
      path: `/flows/${FLOW_ID}`,
      routes: flowRoutes(server({ flows: [scheduled] })),
    });
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: /^Every 60 min/ }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    const minutes = within(side).getByRole('textbox', { name: 'Every (minutes)' });
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '1500');
    // 1, 15 and 150 were valid on the way; none of them is stored.
    expect(readDraft(FLOW_ID)?.flow.triggers[0] ?? scheduled.triggers[0]).toMatchObject({
      everyMinutes: 60,
    });
    await userEvent.tab();
    expect(within(side).getByText('Use a number from 1 to 1440')).toBeTruthy();
    expect(readDraft(FLOW_ID)?.flow.triggers[0] ?? scheduled.triggers[0]).toMatchObject({
      everyMinutes: 60,
    });
  });
});

describe('useNumberField', () => {
  it('keeps a rejected value until the stored value changes', () => {
    const writes: (number | undefined)[] = [];
    const check = numberCheck({ integer: true, min: 1, max: 1440 });
    const { result, rerender } = renderHook(
      ({ stored }: { stored: number | undefined }) =>
        useNumberField(stored, (value) => writes.push(value), check),
      { initialProps: { stored: 5 } },
    );
    act(() => {
      result.current.onChange(Number.NaN);
    });
    expect(result.current.value).toBeNaN();
    expect(result.current.error).toBe('Enter a number');
    act(() => {
      result.current.onChange(2000);
    });
    expect(result.current.error).toBe('Use a number from 1 to 1440');
    act(() => {
      result.current.commit();
    });
    expect(writes).toEqual([]);
    rerender({ stored: 7 });
    expect(result.current.value).toBe(7);
    expect(result.current.error).toBeUndefined();
    act(() => {
      result.current.onChange(9);
    });
    expect(writes).toEqual([]);
    act(() => {
      result.current.commit();
    });
    expect(writes).toEqual([9]);
  });

  const registry = () => {
    const states = new Map<string, string>();
    const report = (id: string, state: string | undefined) => {
      if (state === undefined) states.delete(id);
      else states.set(id, state);
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <NumberErrorsProvider value={report}>{children}</NumberErrorsProvider>
    );
    return { states, wrapper };
  };

  it('reports nothing once a box that was empty is emptied again and left', () => {
    const { states, wrapper } = registry();
    const writes: (number | undefined)[] = [];
    const { result } = renderHook(() => useNumberField(undefined, (v) => writes.push(v)), {
      wrapper,
    });
    act(() => {
      result.current.onChange(3);
    });
    expect([...states.values()]).toEqual(['']);
    act(() => {
      result.current.onChange(undefined);
    });
    act(() => {
      result.current.commit();
    });
    expect(states.size).toBe(0);
    expect(writes).toEqual([]);
  });

  it('reports an emptied required box as an error', () => {
    const { states, wrapper } = registry();
    const { result } = renderHook(
      () => useNumberField(5, () => undefined, undefined, { required: true }),
      { wrapper },
    );
    act(() => {
      result.current.onChange(undefined);
    });
    expect(result.current.error).toBe('Enter a number');
    expect([...states.values()]).toEqual(['Enter a number']);
  });

  it('numberCheck words each rule as a fix', () => {
    expect(numberCheck({ integer: true })(1.5)).toBe('Use a whole number');
    expect(numberCheck({ min: 1, max: 5 })(9)).toBe('Use a number from 1 to 5');
    expect(numberCheck({ min: 1 })(0)).toBe('Use 1 or more');
    expect(numberCheck({ max: 5 })(9)).toBe('Use 5 or less');
    expect(numberCheck({ integer: true, min: 1 })(3)).toBeUndefined();
  });
});
