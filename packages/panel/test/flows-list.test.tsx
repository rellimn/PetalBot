import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  FLOW_ID,
  SUBFLOW_ID,
  flow,
  flowRoutes,
  run,
  server,
  subflow,
  type FlowsServer,
} from './flows-fixtures.ts';
import { modUser, renderApp, reply } from './harness.tsx';

const raidFlow = flow({
  name: 'Raid thanks',
  triggers: [{ type: 'event', event: 'stream.raid', major: 2, filter: {} }],
});

async function renderList(
  state: FlowsServer,
  options: { user?: typeof modUser; permissions?: Record<string, boolean> } = {},
) {
  const harness = await renderApp({
    path: '/flows',
    ...(options.user ? { user: options.user } : {}),
    ...(options.permissions ? { permissions: options.permissions } : {}),
    routes: {
      ...flowRoutes(state),
      [`PUT /api/flows/${FLOW_ID}/enabled`]: ({ body }) => ({
        flow: state.flows[0],
        enabled: (body as { enabled: boolean }).enabled,
        attention: null,
        problems: [],
        updatedAt: 1000,
      }),
      'POST /api/flows': ({ body }) =>
        reply(201, {
          flow: { ...(body as object), id: '01JNEW0000000000000000000A', schemaVersion: 2 },
          problems: [],
          updatedAt: 2000,
        }),
    },
  });
  await screen.findByRole('heading', { name: 'Flows' });
  return harness;
}

describe('Flows list', () => {
  it('lists flows with trigger, last run and runs today', async () => {
    await renderList(
      server({
        flows: [raidFlow],
        rows: { [FLOW_ID]: { lastRun: run({ status: 'error' }), runsToday: 3 } },
      }),
    );
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    expect(within(row).getByText('Raid')).toBeTruthy();
    expect(within(row).getByText('Error')).toBeTruthy();
    expect(within(row).getByText('3')).toBeTruthy();
  });

  it('shows skipped today and several triggers', async () => {
    const both = {
      ...raidFlow,
      triggers: [
        ...raidFlow.triggers,
        { type: 'manual' as const },
        { type: 'schedule' as const, everyMinutes: 5, onlyWhileLive: false },
      ],
    };
    await renderList(server({ flows: [both], rows: { [FLOW_ID]: { skippedToday: 4 } } }));
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    expect(within(row).getByText('Raid, or Manually +1')).toBeTruthy();
    expect(within(row).getByText('skipped today: 4')).toBeTruthy();
  });

  it('opens a flow from its Open button', async () => {
    const harness = await renderList(server({ flows: [raidFlow] }));
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    await userEvent.click(within(row).getByRole('link', { name: 'Open' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe(`/flows/${FLOW_ID}`);
    });
  });

  it('marks flows that need attention', async () => {
    await renderList(
      server({ flows: [raidFlow], rows: { [FLOW_ID]: { attention: 'stream was removed' } } }),
    );
    expect(await screen.findByText('Needs attention: stream was removed')).toBeTruthy();
  });

  it('keeps the switch off for flows with errors', async () => {
    await renderList(
      server({
        flows: [raidFlow],
        rows: {
          [FLOW_ID]: {
            problems: [
              { message: 'a', severity: 'error' },
              { message: 'b', severity: 'error' },
            ],
          },
        },
      }),
    );
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    expect(within(row).getByText('2 problems')).toBeTruthy();
    expect(
      within(row).getByRole<HTMLButtonElement>('switch', { name: 'Raid thanks on' }).disabled,
    ).toBe(true);
    expect(within(row).getByTitle('Fix the problems first')).toBeTruthy();
  });

  it('switches a flow on', async () => {
    const harness = await renderList(server({ flows: [raidFlow] }));
    await userEvent.click(await screen.findByRole('switch', { name: 'Raid thanks on' }));
    await waitFor(() => {
      expect(harness.requests).toContainEqual({
        method: 'PUT',
        path: `/api/flows/${FLOW_ID}/enabled`,
        body: { enabled: true },
      });
    });
  });

  it('lists subflows with inputs and callers', async () => {
    const thank = subflow({ inputs: [{ name: 'amount', type: 'number' }] });
    await renderList(
      server({ flows: [raidFlow, thank], rows: { [SUBFLOW_ID]: { usedBy: [FLOW_ID] } } }),
    );
    const section = await screen.findByRole('region', { name: 'Subflows' });
    const row = within(section).getByRole('row', { name: /Thank/ });
    expect(within(row).getByText('amount: number')).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Raid thanks' })).toBeTruthy();
  });

  it('creates a flow from a grouped trigger list', async () => {
    const harness = await renderList(server());
    await userEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    const dialog = await screen.findByRole('dialog', { name: 'New flow' });
    const select = within(dialog).getByLabelText<HTMLSelectElement>('Starts when');
    const stream = [...select.querySelectorAll('optgroup')].find((g) => g.label === 'stream');
    expect([...(stream?.querySelectorAll('option') ?? [])].map((o) => o.textContent)).toContain(
      'Raid',
    );
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Raid thanks');
    await userEvent.selectOptions(select, 'event:stream.raid');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/flows/01JNEW0000000000000000000A');
    });
    expect(harness.requests.find((r) => r.method === 'POST')?.body).toEqual({
      kind: 'flow',
      name: 'Raid thanks',
      triggers: [{ type: 'event', event: 'stream.raid', major: 2, filter: {} }],
      blocks: [],
    });
  });

  it('opens a new subflow in edit mode', async () => {
    const created = subflow({ id: '01JNEW0000000000000000000B', name: 'Helper' });
    await renderApp({
      path: '/flows',
      routes: {
        ...flowRoutes(server()),
        'POST /api/flows': () => reply(201, { flow: created, problems: [], updatedAt: 2000 }),
        [`GET /api/flows/${created.id}`]: () => ({
          flow: created,
          enabled: false,
          attention: null,
          problems: [],
          updatedAt: 2000,
        }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New subflow' }));
    const dialog = await screen.findByRole('dialog', { name: 'New subflow' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Helper');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    const name = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Flow name' });
    expect(name.value).toBe('Helper');
    expect(screen.queryByText('You have a draft of this flow.')).toBeNull();
    expect(screen.queryByText('Not saved')).toBeNull();
    localStorage.clear();
  });

  it('has no mods switch: permissions live on their own page', async () => {
    await renderList(server());
    expect(await screen.findByRole('button', { name: 'New flow' })).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Mods may edit flows' })).toBeNull();
  });

  it('lets mods with Edit flows create flows', async () => {
    await renderList(server(), { user: modUser, permissions: { 'core.editFlows': true } });
    expect(await screen.findByRole('button', { name: 'New flow' })).toBeTruthy();
    expect(screen.queryByText("Mods can't edit flows (Admin > Permissions).")).toBeNull();
  });

  it('hides edit controls from mods without Edit flows', async () => {
    await renderList(server({ flows: [raidFlow] }), { user: modUser });
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    expect(screen.getByText("Mods can't edit flows (Admin > Permissions).")).toBeTruthy();
    expect(within(row).getByText('Off')).toBeTruthy();
    expect(within(row).queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New flow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New subflow' })).toBeNull();
  });

  it('refreshes when the server announces a change', async () => {
    const state = server({ flows: [raidFlow] });
    const harness = await renderList(state);
    await screen.findByRole('row', { name: /Raid thanks/ });
    expect(harness.socket.ofType('flows')).toMatchObject([{ enabled: true }]);
    state.flows = [{ ...raidFlow, name: 'Raid party' }];
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    expect(await screen.findByRole('row', { name: /Raid party/ })).toBeTruthy();
  });
});
