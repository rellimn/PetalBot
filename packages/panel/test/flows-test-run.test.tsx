import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Flow } from '@petalbot/flows';
import { placeholderPayload } from '../src/flows/values.ts';
import { readDraft } from '../src/flows/draft.ts';
import {
  FLOW_ID,
  SUBFLOW_ID,
  catalog,
  flow,
  flowRoutes,
  run,
  server,
  step,
  subflow,
  text,
} from './flows-fixtures.ts';
import { apiError, pluginInfo, renderApp, type Handler } from './harness.tsx';

afterEach(() => {
  localStorage.clear();
});

const greeter = flow({ blocks: [step('rep1', 'chat.reply', { text: text('Hi!') })] });
const RUN_ID = '01JRUN00000000000000000042';
const recentMessage = {
  id: '01JEVT00000000000000000001',
  timestamp: Date.UTC(2026, 9, 18, 12, 0),
  who: 'Mia',
  summary: 'hello bot',
  payload: {
    id: 'm1',
    source: { platform: 'twitch', connection: 'twitch:robin' },
    user: { id: 'u1', login: 'mia', displayName: 'Mia' },
    text: 'hello bot',
    timestamp: 1,
    fromBot: false,
  },
};

async function openTest(stored: Flow, routes: Record<string, Handler> = {}) {
  const harness = await renderApp({
    path: `/flows/${stored.id}`,
    plugins: [pluginInfo('chat', { panel: undefined })],
    routes: {
      ...flowRoutes(server({ flows: [stored] })),
      ['POST /api/flows/recent-events']: () => ({ events: [] }),
      [`POST /api/flows/${stored.id}/test`]: () => ({ runId: RUN_ID }),
      [`GET /api/flows/${stored.id}/runs`]: () => ({ runs: [] }),
      [`GET /api/flows/runs/${RUN_ID}`]: () => ({ ...run({ id: RUN_ID }), record: null }),
      ...routes,
    },
  });
  await screen.findByRole('heading', { level: 1 });
  return harness;
}

const answerConnections = async (harness: Awaited<ReturnType<typeof openTest>>) => {
  await waitFor(() => {
    expect(harness.socket.ofType('rpc').some((m) => m.name === 'chat.connections')).toBe(true);
  });
  act(() => {
    harness.socket.answer(
      'rpc',
      [{ id: 'twitch:robin', platform: 'twitch' }],
      (m) => m.name === 'chat.connections',
    );
  });
};

const posted = (harness: Awaited<ReturnType<typeof openTest>>, id = FLOW_ID) =>
  harness.requests.find((r) => r.method === 'POST' && r.path === `/api/flows/${id}/test`)?.body as
    { values: Record<string, unknown>; entry?: number; flow?: Flow } | undefined;

describe('Test runs', () => {
  it('tests with a recent event', async () => {
    const harness = await openTest(greeter, {
      ['POST /api/flows/recent-events']: () => ({ events: [recentMessage] }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    expect(within(dialog).getByText('This test does everything for real.')).toBeTruthy();
    expect(await within(dialog).findByText(/hello bot/)).toBeTruthy();
    expect(within(dialog).getByText(/Mia/)).toBeTruthy();
    expect(
      within(dialog).getByRole<HTMLInputElement>('radio', { name: 'A recent event' }).checked,
    ).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe(`/flows/${FLOW_ID}/runs/${RUN_ID}`);
    });
    expect(posted(harness)?.values).toEqual(recentMessage.payload);
  });

  it('falls back to placeholders without recent events', async () => {
    const harness = await openTest(greeter);
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await answerConnections(harness);
    await waitFor(() => {
      expect(
        within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Placeholder values' }).checked,
      ).toBe(true);
    });
    await waitFor(() => {
      expect(
        within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'source.connection' }).value,
      ).toBe('twitch:robin');
    });
  });

  it('leaves optional values out until included', async () => {
    const harness = await openTest(greeter);
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await answerConnections(harness);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(posted(harness)).toBeDefined();
    });
    expect(posted(harness)?.values).not.toHaveProperty('replyTo');
    expect(posted(harness)?.values).toMatchObject({
      user: { id: 'test-viewer', login: 'testviewer', displayName: 'TestViewer' },
      source: { platform: 'twitch', connection: 'twitch:robin' },
    });
  });

  it("sets a viewer's extra fields", async () => {
    const harness = await openTest(greeter);
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await answerConnections(harness);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Moderator' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(posted(harness)?.values).toMatchObject({
        user: { badges: { moderator: true, vip: false } },
      });
    });
  });

  it('includes an optional value when ticked', async () => {
    const harness = await openTest(greeter);
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await answerConnections(harness);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Include Reply to' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(posted(harness)?.values).toHaveProperty('replyTo');
    });
  });

  it("edits a recent event's values", async () => {
    await openTest(greeter, {
      ['POST /api/flows/recent-events']: () => ({ events: [recentMessage] }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await within(dialog).findByText(/hello bot/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit values' }));
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'text' }).value).toBe(
      'hello bot',
    );
    expect(
      within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Placeholder values' }).checked,
    ).toBe(true);
  });

  it('shows why a recent event was refused', async () => {
    await openTest(greeter, {
      ['POST /api/flows/recent-events']: () => ({ events: [recentMessage] }),
      [`POST /api/flows/${FLOW_ID}/test`]: () =>
        apiError(400, 'validation', 'Invalid trigger values of chat.message', {
          issues: [{ path: ['text'], message: 'Required' }],
        }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await within(dialog).findByText(/hello bot/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    // A toast is announced through a second, hidden copy for a moment.
    expect(
      (await screen.findAllByText(/Invalid trigger values of chat.message/)).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole('dialog', { name: 'Test run' })).toBeTruthy();
  });

  it('tests the draft in edit mode', async () => {
    const harness = await openTest(greeter);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const name = await screen.findByRole('textbox', { name: 'Flow name' });
    await userEvent.type(name, ' 2');
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    expect(within(dialog).queryByText('Tests the saved version')).toBeNull();
    await answerConnections(harness);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe(`/flows/${FLOW_ID}/runs/${RUN_ID}`);
    });
    expect(posted(harness)?.flow?.name).toBe('Greeter 2');
    expect(screen.queryByRole('dialog', { name: 'Leave without saving?' })).toBeNull();
    expect(readDraft(FLOW_ID)?.flow.name).toBe('Greeter 2');
  });

  it('tests the saved version outside edit mode', async () => {
    const harness = await openTest(greeter);
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await answerConnections(harness);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(posted(harness)).toBeDefined();
    });
    expect(posted(harness)).not.toHaveProperty('flow');
    expect(screen.queryByText('Tests the saved version')).toBeNull();
  });

  it('asks which trigger first', async () => {
    const harness = await openTest(
      flow({
        triggers: [
          { type: 'event', event: 'chat.message', major: 4, filter: {} },
          { type: 'event', event: 'stream.raid', major: 2, filter: {} },
          { type: 'manual' },
        ],
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await answerConnections(harness);
    const which = within(dialog).getByRole('combobox', { name: 'Trigger' });
    await userEvent.selectOptions(which, '2');
    expect(await within(dialog).findByRole('textbox', { name: 'from.displayName' })).toBeTruthy();
    await userEvent.selectOptions(which, '3');
    expect(within(dialog).getByText('This flow needs no values to start.')).toBeTruthy();
    await userEvent.selectOptions(which, '2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(posted(harness)?.entry).toBe(2);
    });
    expect(posted(harness)?.values).toMatchObject({ from: { displayName: 'TestViewer' } });
  });

  it('test runs a subflow with its inputs', async () => {
    const helper = subflow({
      inputs: [
        { name: 'amount', type: 'number' },
        { name: 'who', type: 'viewer' },
      ],
    });
    const harness = await openTest(helper);
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await answerConnections(harness);
    expect(within(dialog).getByRole('spinbutton', { name: 'amount' })).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(posted(harness, SUBFLOW_ID)?.values).toEqual({
        amount: 42,
        who: {
          id: 'test-viewer',
          login: 'testviewer',
          displayName: 'TestViewer',
          platform: 'twitch',
          connection: 'twitch:robin',
        },
      });
    });
  });

  it('confirms Run with its own wording and explains both buttons', async () => {
    await openTest(flow({ triggers: [{ type: 'manual' }] }));
    expect(screen.getByRole('button', { name: 'Run' }).title).toBe(
      'Start the flow now, as if it was triggered',
    );
    expect(screen.getByRole('button', { name: 'Test run' }).title).toBe(
      'Start it with values you choose; marked Test',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Run the flow?' });
    expect(within(dialog).getByText('This runs the flow for real.')).toBeTruthy();
    expect(within(dialog).queryByText(/This test does everything for real/)).toBeNull();
  });

  it('runs a manual flow', async () => {
    const harness = await openTest(flow({ triggers: [{ type: 'manual' }] }), {
      [`POST /api/flows/${FLOW_ID}/run`]: () => ({ runId: RUN_ID }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Run the flow?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe(`/flows/${FLOW_ID}/runs/${RUN_ID}`);
    });
  });
});

describe('Test run dialog states', () => {
  it('run confirmed twice starts one run', async () => {
    let release: () => void = () => undefined;
    const harness = await openTest(flow({ triggers: [{ type: 'manual' }] }), {
      [`POST /api/flows/${FLOW_ID}/run`]: () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ runId: RUN_ID });
          };
        }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Run the flow?' });
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Run for real' });
    // Both clicks before React renders the busy state (one task, as a fast double click can be).
    act(() => {
      confirm.click();
      confirm.click();
    });
    await waitFor(() => {
      expect(confirm.disabled).toBe(true);
    });
    const runs = () =>
      harness.requests.filter((r) => r.method === 'POST' && r.path === `/api/flows/${FLOW_ID}/run`);
    expect(runs()).toHaveLength(1);
    act(() => {
      release();
    });
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe(`/flows/${FLOW_ID}/runs/${RUN_ID}`);
    });
    expect(runs()).toHaveLength(1);
  });

  it('test dialog shows a failed recent events load', async () => {
    let fail = true;
    await openTest(greeter, {
      ['POST /api/flows/recent-events']: () =>
        fail ? apiError(500, 'internal', 'Down') : { events: [recentMessage] },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    expect(await within(dialog).findByText("Couldn't load recent events.")).toBeTruthy();
    fail = false;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText(/hello bot/)).toBeTruthy();
  });
});

describe('placeholderPayload', () => {
  it('builds the input shape with optional fields left out', () => {
    const trigger = catalog.triggers.find((t) => t.id === 'chat.message');
    if (!trigger) throw new Error('no chat.message');
    const payload = placeholderPayload(trigger, 'twitch:robin');
    expect(payload).toMatchObject({
      source: { platform: 'twitch', connection: 'twitch:robin' },
      user: { id: 'test-viewer', login: 'testviewer', displayName: 'TestViewer' },
      text: 'sample text',
      fromBot: false,
    });
    expect(payload).not.toHaveProperty('replyTo');
    expect(payload.user).not.toHaveProperty('platform');
    expect(payload.user).toMatchObject({
      badges: { broadcaster: false, moderator: false, vip: false, subscriber: false },
    });
  });
});
