import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Block, Flow } from '@petalbot/flows';
import { FLOW_ID, catalog, fixed, flow, flowRoutes, server, step, text } from './flows-fixtures.ts';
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
  it('opens the picker for Use a value when nothing is bound', async () => {
    const { side } = await editBlock(
      flow({ blocks: [step('snd1', 'chat.send', { text: text('hi') })] }),
      'Send chat message',
    );
    const field = within(side).getByRole('group', { name: 'text' });
    await userEvent.click(within(field).getByRole('button', { name: 'Use a value' }));
    expect(await screen.findByRole('dialog', { name: 'Values' })).toBeTruthy();
  });

  it('picks a value from the tree', async () => {
    const { harness, side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    await openMore(side);
    await userEvent.click(within(side).getByRole('button', { name: 'viewer: choose a value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    const shortcuts = within(picker).getByRole('region', { name: 'Shortcuts' });
    expect(within(shortcuts).getByText('shortcut for message.user')).toBeTruthy();
    const expand = within(picker).getByRole('button', { name: 'Expand message' });
    expect(expand.querySelector('.lucide-chevron-left')).not.toBeNull();
    await userEvent.click(expand);
    expect(
      within(picker)
        .getByRole('button', { name: 'Collapse message' })
        .querySelector('.lucide-chevron-down'),
    ).not.toBeNull();
    const message = within(picker).getByRole('treeitem', { name: 'message' });
    expect(within(message).getByRole('button', { name: /^user viewer/ })).toBeTruthy();
    expect(within(message).getByRole('button', { name: /^replyTo object, optional/ })).toBeTruthy();
    await userEvent.click(within(message).getByRole('button', { name: 'Expand replyTo' }));
    const replyTo = within(picker).getByRole('treeitem', { name: 'message.replyTo' });
    await userEvent.click(within(replyTo).getByRole('button', { name: /^user viewer/ }));
    expect(screen.queryByRole('dialog', { name: 'Values' })).toBeNull();
    expect(settingsOf(await save(harness)).viewer).toEqual({
      kind: 'value',
      expr: 'message.replyTo.user',
      ifMissing: 'stop',
    });
  });

  it('inserts the shortcut for message.user', async () => {
    const stored = flow({
      blocks: [
        step('tmo1', 'chat.timeout', {
          seconds: fixed(60),
          viewer: { kind: 'value', expr: 'message.replyTo.user', ifMissing: 'stop' },
        }),
      ],
    });
    const { harness, side } = await editBlock(stored, 'Time out');
    await userEvent.click(within(side).getByRole('button', { name: 'viewer: choose a value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('button', { name: 'Expand message' }));
    const message = within(picker).getByRole('treeitem', { name: 'message' });
    const user = within(message).getByRole('treeitem', { name: 'message.user' });
    await userEvent.click(within(user).getByRole('button', { name: /^user viewer/ }));
    expect(settingsOf(await save(harness)).viewer).toMatchObject({ expr: 'user' });
  });

  it('offers only fitting values', async () => {
    const { side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    await openMore(side);
    await userEvent.click(within(side).getByRole('button', { name: 'viewer: choose a value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('button', { name: 'Expand message' }));
    expect(within(picker).queryByRole('treeitem', { name: 'message.text' })).toBeNull();
    expect(within(picker).getByRole('treeitem', { name: 'message.user' })).toBeTruthy();
    await userEvent.type(within(picker).getByRole('textbox', { name: 'Search values' }), 'reply');
    expect(
      within(picker).getByRole('button', { name: /^message.replyTo.user viewer/ }),
    ).toBeTruthy();
  });

  it('switches between fixed and value', async () => {
    const { harness, side } = await editBlock(flow({ blocks: [timeout] }), 'Time out');
    const seconds = within(side).getByRole('group', { name: 'seconds' });
    expect(
      within(seconds).getByRole<HTMLInputElement>('spinbutton', { name: 'seconds' }).value,
    ).toBe('60');
    await userEvent.click(within(seconds).getByRole('button', { name: 'Use a value' }));
    expect(within(seconds).getByRole('button', { name: 'seconds: choose a value' })).toBeTruthy();
    await userEvent.click(within(seconds).getByRole('button', { name: 'Type it in' }));
    const input = within(seconds).getByRole('spinbutton', { name: 'seconds' });
    await userEvent.clear(input);
    await userEvent.type(input, '30');
    expect(settingsOf(await save(harness)).seconds).toEqual({ kind: 'fixed', value: 30 });
  });

  it('inserts a value into a template', async () => {
    const reply = step('rep1', 'chat.reply', { text: text('Hi ') });
    const { harness, side } = await editBlock(flow({ blocks: [reply] }), 'Reply in chat');
    const box = within(side).getByRole('textbox', { name: 'text' });
    await userEvent.click(box);
    await userEvent.keyboard('{End}');
    await userEvent.click(within(side).getByRole('button', { name: 'Insert value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('button', { name: 'Expand message' }));
    await userEvent.click(within(picker).getByRole('button', { name: /^text text/ }));
    expect(within(side).getByRole<HTMLTextAreaElement>('textbox', { name: 'text' }).value).toBe(
      'Hi {message.text}',
    );
    expect(settingsOf(await save(harness)).text).toEqual({
      kind: 'text',
      template: 'Hi {message.text}',
    });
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
    expect(within(more).getByRole('group', { name: 'target' })).toBeTruthy();
    await openMore(side);
    const target = within(more).getByRole('group', { name: 'target' });
    await userEvent.click(within(target).getByRole('button', { name: 'Type it in' }));
    await userEvent.type(within(side).getByRole('textbox', { name: 'target' }), 'twitch:other');
    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Flow' }).textContent).toContain(
        'target: twitch:other',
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
    const select = within(side).getByRole<HTMLSelectElement>('combobox', { name: 'loud' });
    expect(select.value).toBe('');
    await userEvent.selectOptions(select, 'no');
    expect(settingsOf(await save(harness)).loud).toEqual({ kind: 'fixed', value: false });
  });
});
