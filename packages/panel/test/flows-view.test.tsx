import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Block, Flow } from '@petalbot/flows';
import {
  FLOW_ID,
  SUBFLOW_ID,
  fixed,
  flow,
  flowRoutes,
  server,
  step,
  subflow,
  text,
  type FlowsServer,
} from './flows-fixtures.ts';
import { modUser, pluginInfo, renderApp } from './harness.tsx';

const reply = step('rep1', 'chat.reply', { text: text('Hi {message.user.displayName}!') });

async function renderFlow(
  stored: Flow,
  options: {
    user?: typeof modUser;
    state?: Partial<FlowsServer>;
    path?: string;
    permissions?: Record<string, boolean>;
  } = {},
) {
  const state = server({ flows: [stored], ...options.state });
  const harness = await renderApp({
    path: options.path ?? `/flows/${stored.id}`,
    plugins: [pluginInfo('counter', { panel: undefined })],
    ...(options.user ? { user: options.user } : {}),
    ...(options.permissions ? { permissions: options.permissions } : {}),
    routes: flowRoutes(state),
  });
  await screen.findByRole('heading', { level: 1, name: stored.name });
  return { harness, state };
}

const row = (name: string) => {
  const head = screen.getByRole('button', { name: new RegExp(`^${name}`) });
  const found = head.parentElement;
  if (!(found instanceof HTMLElement)) throw new Error(`no row ${name}`);
  return found;
};

describe('Flow page, read-only', () => {
  it('shows the trigger and compact steps', async () => {
    await renderFlow(flow({ blocks: [reply] }));
    const canvas = screen.getByRole('group', { name: 'Flow' });
    expect(within(canvas).getByRole('button', { name: /Chat message/ })).toBeTruthy();
    const replyRow = row('Reply in chat');
    expect(within(replyRow).getByText('chat')).toBeTruthy();
    expect(replyRow.textContent).toContain('Text: "Hi {message.user.displayName}!"');
    expect(within(replyRow).getByText('{message.user.displayName}').className).toMatch(/token/);
    expect(replyRow.textContent).not.toContain('To:');
  });

  it('shows every trigger and selects one', async () => {
    const raid = { type: 'event', event: 'stream.raid', major: 2, filter: {} } as const;
    const chat = {
      type: 'event',
      event: 'chat.message',
      major: 4,
      filter: {},
      onlyWhen: {
        match: 'all',
        not: false,
        items: [
          {
            left: { kind: 'value', expr: 'message.text', ifMissing: 'stop' },
            op: 'contains',
            right: text('!hi'),
            not: false,
          },
        ],
      },
    } as const;
    await renderFlow(flow({ triggers: [raid, chat] }));
    const canvas = screen.getByRole('group', { name: 'Flow' });
    expect(within(canvas).getByRole('button', { name: /^Raid, or Chat message/ })).toBeTruthy();
    await userEvent.click(within(canvas).getByRole('button', { name: 'Trigger 2: Chat message' }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    expect(within(side).getByRole('heading', { name: 'Chat message' })).toBeTruthy();
    const onlyWhen = within(side).getByRole('region', { name: 'Only when' });
    expect(onlyWhen.textContent).toContain('message.text');
    expect(onlyWhen.textContent).toContain('contains');
    expect(within(side).queryByRole('button', { name: 'Remove trigger' })).toBeNull();
  });

  it('shows failure handling on the row', async () => {
    const continuing = step(
      'snd1',
      'chat.send',
      { text: text('a') },
      {
        onFailure: { mode: 'continue' },
      },
    );
    const handled = step(
      'snd2',
      'chat.send',
      { text: text('b') },
      {
        name: 'Warn',
        onFailure: {
          mode: 'handle',
          blocks: [
            step('snd3', 'chat.send', { text: text('c') }, { name: 'One' }),
            step('snd4', 'chat.send', { text: text('d') }, { name: 'Two' }),
          ],
        },
      },
    );
    await renderFlow(flow({ blocks: [continuing, handled] }));
    expect(within(row('Send chat message')).getByText('continue on fail')).toBeTruthy();
    expect(within(row('Warn')).getByText('on fail: 2 steps')).toBeTruthy();
    expect(screen.getByText('If this fails')).toBeTruthy();
    expect(screen.getByText('The flow stops here')).toBeTruthy();
  });

  it('tags an If by unreadable checks', async () => {
    const continuing: Block = {
      id: 'if01',
      name: 'If',
      type: 'if' as const,
      condition: { match: 'all' as const, not: false, items: [] },
      then: [],
      else: [],
      onFailure: { mode: 'continue' as const },
    };
    const handled: Block = {
      ...continuing,
      id: 'if02',
      name: 'Check two',
      onFailure: {
        mode: 'handle',
        blocks: [
          step('snd3', 'chat.send', { text: text('c') }, { name: 'One' }),
          step('snd4', 'chat.send', { text: text('d') }, { name: 'Two' }),
        ],
      },
    };
    await renderFlow(flow({ blocks: [continuing, handled] }));
    expect(within(row('If')).getByText('if unreadable: continue')).toBeTruthy();
    expect(within(row('Check two')).getByText('if unreadable: 2 steps')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^If/ }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    expect(within(side).getByRole('region', { name: "If a check can't be read" })).toBeTruthy();
  });

  it('never folds Run subflow inputs', async () => {
    const thank = subflow({ inputs: [{ name: 'Who', type: 'viewer' }] });
    const caller = flow({
      blocks: [
        {
          id: 'rs01',
          name: 'Thank',
          type: 'runSubflow',
          subflow: SUBFLOW_ID,
          inputs: { who: { kind: 'value', expr: 'user', ifMissing: 'stop' } },
          onFailure: { mode: 'stop' },
        },
      ],
    });
    await renderFlow(caller, { state: { flows: [caller, thank] } });
    expect(row('Thank').textContent).toContain('Who:');
    await userEvent.click(screen.getByRole('button', { name: /^Thank/ }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    expect(within(side).queryByText('More options')).toBeNull();
    expect(
      within(within(side).getByRole('region', { name: 'Settings' })).getByText('Who'),
    ).toBeTruthy();
  });

  it('shows counter names instead of ids', async () => {
    const { harness } = await renderFlow(
      flow({ blocks: [step('inc1', 'counter.increment', { counter: fixed('c1') })] }),
    );
    await waitFor(() => {
      expect(harness.socket.ofType('rpc').some((m) => m.name === 'counter.options')).toBe(true);
    });
    act(() => {
      harness.socket.answer(
        'rpc',
        [{ value: 'c1', label: 'Deaths' }],
        (m) => m.name === 'counter.options',
      );
    });
    expect(await within(row('Increment counter')).findByText('Deaths')).toBeTruthy();
  });

  it('draws If lanes without hint text', async () => {
    const check: Block = {
      id: 'if01',
      name: 'If',
      type: 'if',
      condition: {
        match: 'any',
        not: false,
        items: [
          {
            left: { kind: 'value', expr: 'message.text', ifMissing: 'stop' },
            op: 'startsWith',
            right: fixed('!so'),
            not: false,
          },
        ],
      },
      then: [reply],
      else: [],
      onFailure: { mode: 'stop' },
    };
    await renderFlow(flow({ blocks: [check] }));
    expect(screen.getByText('Then')).toBeTruthy();
    expect(screen.getByText('Else')).toBeTruthy();
    expect(screen.getByText('any of')).toBeTruthy();
    expect(row('If').textContent).toContain('message.textstarts with"!so"');
    expect(document.body.textContent).not.toMatch(/when every check|when any check/);
  });

  it("renders blocks the catalog doesn't know", async () => {
    await renderFlow(flow({ blocks: [step('gst1', 'gone.thing', { x: fixed(1) })] }), {
      state: {
        rows: {},
      },
    });
    expect(screen.getAllByText('gone.thing').length).toBeGreaterThan(0);
    expect(within(row('gone.thing')).getByText('gone.thing is not offered to flows')).toBeTruthy();
  });

  it('shows folded settings under More options in the side panel', async () => {
    await renderFlow(flow({ blocks: [reply] }));
    await userEvent.click(screen.getByRole('button', { name: /^Reply in chat/ }));
    const side = screen.getByRole('complementary', { name: 'Selected step' });
    const more = within(side).getByText('More options').closest('details');
    expect(more?.open).toBe(false);
    expect(within(more as HTMLElement).getByText('To')).toBeTruthy();
    expect(within(side).getByText('Stop the flow')).toBeTruthy();
  });

  it('shows callers instead of runs for a subflow', async () => {
    const caller = flow({ name: 'Raid thanks' });
    const thank = subflow({ inputs: [{ name: 'Amount', type: 'number' }] });
    const state = server({ flows: [caller, thank], rows: { [SUBFLOW_ID]: { usedBy: [FLOW_ID] } } });
    await renderApp({ path: `/flows/${SUBFLOW_ID}`, routes: flowRoutes(state) });
    await screen.findByRole('heading', { level: 1, name: 'Thank' });
    expect(screen.getByText('Used by')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Raid thanks' })).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Flow' })).getByText('Amount:')).toBeTruthy();
  });

  it('hides edit controls from view-only mods', async () => {
    await renderFlow(flow({ blocks: [reply] }), { user: modUser });
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText('Off')).toBeTruthy();
  });

  it('shows why a flow needs attention', async () => {
    await renderFlow(flow(), {
      state: { rows: { [FLOW_ID]: { attention: 'chat is gone' } } },
    });
    expect(screen.getByText('Needs attention: chat is gone')).toBeTruthy();
  });
});

describe('Flow page, mods setting', () => {
  const manual = flow({ name: 'Socials', triggers: [{ type: 'manual' }] });

  it('lets the owner allow mods from the menu on manual flows', async () => {
    const { harness } = await renderFlow(manual);
    await userEvent.click(screen.getByRole('button', { name: 'More flow actions' }));
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Let mods run it from widgets' }),
    );
    await waitFor(() => {
      expect(harness.requests).toContainEqual(
        expect.objectContaining({
          method: 'PUT',
          path: `/api/flows/${FLOW_ID}/mods`,
          body: { modsMayUse: true },
        }),
      );
    });
  });

  it('leaves the mods setting out for mods', async () => {
    await renderFlow(manual, { user: modUser, permissions: { 'core.editFlows': true } });
    // The menu shows once the mod's permissions are loaded.
    await userEvent.click(await screen.findByRole('button', { name: 'More flow actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Delete flow...' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /mods run it/ })).toBeNull();
  });

  it('leaves the mods setting out for flows without Manually', async () => {
    await renderFlow(flow());
    await userEvent.click(screen.getByRole('button', { name: 'More flow actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Delete flow...' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /mods run it/ })).toBeNull();
  });
});
