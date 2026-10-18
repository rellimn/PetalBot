import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Flow } from '@petalbot/flows';
import { placeholderPayload } from '../src/flows/values.ts';
import { FLOW_ID, catalog, flow, flowRoutes, server, step, text } from './flows-fixtures.ts';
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
    path: `/flows/${FLOW_ID}`,
    plugins: [pluginInfo('chat', { panel: undefined })],
    routes: {
      ...flowRoutes(server({ flows: [stored] })),
      [`GET /api/flows/${FLOW_ID}/recent-events`]: () => ({ events: [] }),
      [`POST /api/flows/${FLOW_ID}/test`]: () => ({ runId: RUN_ID }),
      [`GET /api/flows/${FLOW_ID}/runs`]: () => ({ runs: [] }),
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

const posted = (harness: Awaited<ReturnType<typeof openTest>>) =>
  harness.requests.find((r) => r.method === 'POST' && r.path === `/api/flows/${FLOW_ID}/test`)
    ?.body as { values: Record<string, unknown> } | undefined;

describe('Test runs', () => {
  it('tests with a recent event', async () => {
    const harness = await openTest(greeter, {
      [`GET /api/flows/${FLOW_ID}/recent-events`]: () => ({ events: [recentMessage] }),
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
      [`GET /api/flows/${FLOW_ID}/recent-events`]: () => ({ events: [recentMessage] }),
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
      [`GET /api/flows/${FLOW_ID}/recent-events`]: () => ({ events: [recentMessage] }),
      [`POST /api/flows/${FLOW_ID}/test`]: () =>
        apiError(400, 'validation', 'Invalid trigger values of chat.message', {
          issues: [{ path: ['text'], message: 'Required' }],
        }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    await within(dialog).findByText(/hello bot/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    expect(await screen.findByText(/Invalid trigger values of chat.message/)).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Test run' })).toBeTruthy();
  });

  it('says it tests the saved version while a draft is dirty', async () => {
    await openTest(greeter);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const name = await screen.findByRole('textbox', { name: 'Flow name' });
    await userEvent.type(name, ' 2');
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test run' });
    expect(within(dialog).getByText('Tests the saved version')).toBeTruthy();
  });

  it('runs a manual flow', async () => {
    const harness = await openTest(flow({ triggers: [{ type: 'manual' }] }), {
      [`POST /api/flows/${FLOW_ID}/run`]: () => ({ runId: RUN_ID }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Run the flow?' });
    expect(within(dialog).getByText(/This test does everything for real./)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe(`/flows/${FLOW_ID}/runs/${RUN_ID}`);
    });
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
