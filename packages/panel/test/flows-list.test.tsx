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
import { apiError, enterSubmitter, modUser, renderApp, reply } from './harness.tsx';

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

  it('opens a flow from its name and from the row menu', async () => {
    const harness = await renderList(server({ flows: [raidFlow] }));
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    expect(within(row).getByRole('link', { name: 'Raid thanks' }).getAttribute('href')).toBe(
      `/flows/${FLOW_ID}`,
    );
    await userEvent.click(within(row).getByRole('button', { name: 'Raid thanks actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Open' }));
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
    const [newFlow] = await screen.findAllByRole('button', { name: 'New flow' });
    if (newFlow === undefined) throw new Error('no New flow button');
    await userEvent.click(newFlow);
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

  it('Enter in New flow creates it once', async () => {
    let release: () => void = () => undefined;
    const harness = await renderApp({
      path: '/flows',
      routes: {
        ...flowRoutes(server({ flows: [raidFlow] })),
        'POST /api/flows': ({ body }) =>
          new Promise((resolve) => {
            release = () => {
              resolve(
                reply(201, {
                  flow: { ...(body as object), id: '01JNEW0000000000000000000A', schemaVersion: 2 },
                  problems: [],
                  updatedAt: 2000,
                }),
              );
            };
          }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    const dialog = await screen.findByRole('dialog', { name: 'New flow' });
    const name = within(dialog).getByLabelText<HTMLInputElement>('Name');
    await userEvent.type(name, 'Raid party');
    // Enter submits through the footer's Create button (a browser's implicit submission).
    const submitter = enterSubmitter(name);
    expect(submitter?.textContent).toBe('Create');
    act(() => {
      name.form?.requestSubmit(submitter);
      name.form?.requestSubmit(submitter);
    });
    await waitFor(() => {
      expect(harness.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    });
    act(() => {
      release();
    });
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/flows/01JNEW0000000000000000000A');
    });
    expect(harness.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    localStorage.clear();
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
    await userEvent.click(await screen.findByRole('button', { name: 'More flow actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'New subflow' }));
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
    expect(await screen.findAllByRole('button', { name: 'New flow' })).not.toHaveLength(0);
    expect(screen.queryByRole('switch', { name: 'Mods may edit flows' })).toBeNull();
  });

  it('lets mods with Edit flows create flows', async () => {
    await renderList(server(), { user: modUser, permissions: { 'core.editFlows': true } });
    expect(await screen.findAllByRole('button', { name: 'New flow' })).not.toHaveLength(0);
    expect(screen.queryByText("Mods can't edit flows.")).toBeNull();
  });

  it('hides edit controls from mods without Edit flows', async () => {
    await renderList(server({ flows: [raidFlow] }), { user: modUser });
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    expect(within(row).getByText('Off')).toBeTruthy();
    expect(within(row).queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New flow' })).toBeNull();
  });

  it('mods see only Export in the menu and the page note', async () => {
    await renderList(server({ flows: [raidFlow] }), { user: modUser });
    await screen.findByRole('row', { name: /Raid thanks/ });
    expect(screen.getByText("Mods can't edit flows.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About editing flows' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'More flow actions' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Export...']);
  });

  it('header has New flow and a menu with New subflow, Import and Export', async () => {
    await renderList(server({ flows: [raidFlow] }));
    const element = screen.getByRole('heading', { level: 1, name: 'Flows' }).closest('header');
    if (element === null) throw new Error('no page header');
    const header = within(element);
    const newFlow = header.getByRole('button', { name: 'New flow' });
    expect(newFlow.querySelector('.lucide-plus')).not.toBeNull();
    const more = header.getByRole('button', { name: 'More flow actions' });
    const buttons = header.getAllByRole('button');
    expect(buttons.indexOf(more)).toBeLessThan(buttons.indexOf(newFlow));
    await userEvent.click(more);
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'New subflow',
      'Import...',
      'Export...',
    ]);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Export...' }));
    expect(await screen.findByRole('dialog', { name: /Export/ })).toBeTruthy();
  });

  it('flows failure shows Try again', async () => {
    let fail = true;
    const state = server({ flows: [raidFlow] });
    const routes = flowRoutes(state);
    await renderApp({
      path: '/flows',
      routes: {
        ...routes,
        'GET /api/flows': (request) =>
          fail ? apiError(500, 'internal', 'Down') : routes['GET /api/flows']?.(request),
      },
    });
    expect(await screen.findByText("Couldn't load flows.")).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('row', { name: /Raid thanks/ })).toBeTruthy();
  });

  it('a failed refresh keeps the list', async () => {
    let fail = false;
    const state = server({ flows: [raidFlow] });
    const routes = flowRoutes(state);
    const harness = await renderApp({
      path: '/flows',
      routes: {
        ...routes,
        'GET /api/flows': (request) =>
          fail ? apiError(500, 'internal', 'Down') : routes['GET /api/flows']?.(request),
      },
    });
    await screen.findByRole('row', { name: /Raid thanks/ });
    fail = true;
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole('row', { name: /Raid thanks/ })).toBeTruthy();
    expect(screen.queryByText("Couldn't load flows.")).toBeNull();
  });

  it('New flow starts in the name box', async () => {
    await renderList(server({ flows: [raidFlow] }));
    await userEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    const dialog = await screen.findByRole('dialog', { name: 'New flow' });
    await waitFor(() => {
      expect(document.activeElement).toBe(within(dialog).getByLabelText('Name'));
    });
  });

  it('filters flows and subflows by name', async () => {
    await renderList(server({ flows: [raidFlow, subflow()] }));
    await screen.findByRole('row', { name: /Raid thanks/ });
    const filter = screen.getByRole('textbox', { name: 'Filter flows' });
    await userEvent.type(filter, 'raid');
    expect(screen.getByRole('row', { name: /Raid thanks/ })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Subflows' })).toBeNull();
    await userEvent.type(filter, 'zzz');
    expect(screen.getByText('No matches')).toBeTruthy();
    expect(screen.getByText('No flow matches "raidzzz".')).toBeTruthy();
  });

  it('a flow row menu opens, exports and deletes', async () => {
    const harness = await renderList(server({ flows: [raidFlow] }));
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    expect(within(row).queryByRole('link', { name: 'Open' })).toBeNull();
    await userEvent.click(within(row).getByRole('button', { name: 'Raid thanks actions' }));
    expect(screen.getByRole('menuitem', { name: 'Open' })).toBeTruthy();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Export...' }));
    const exporting = await screen.findByRole('dialog', { name: /Export/ });
    expect(within(exporting).getByRole('checkbox', { name: /Raid thanks/ })).toHaveProperty(
      'checked',
      true,
    );
    await userEvent.click(within(exporting).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(within(row).getByRole('button', { name: 'Raid thanks actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete...' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete Raid thanks?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.queryByRole('row', { name: /Raid thanks/ })).toBeNull();
    });
    expect(harness.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1);
  });

  it('a used subflow row shows its callers instead of deleting', async () => {
    const thank = subflow();
    await renderList(
      server({ flows: [raidFlow, thank], rows: { [thank.id]: { usedBy: [FLOW_ID] } } }),
    );
    const row = await screen.findByRole('row', { name: new RegExp(thank.name) });
    await userEvent.click(within(row).getByRole('button', { name: `${thank.name} actions` }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete...' }));
    expect(await screen.findByRole('dialog', { name: `Can't delete ${thank.name}` })).toBeTruthy();
  });

  it('subflow inputs show type labels', async () => {
    const thank = subflow({ inputs: [{ name: 'loud', type: 'yesno' }] });
    await renderList(server({ flows: [raidFlow, thank] }));
    const table = await screen.findByRole('region', { name: 'Subflows' });
    expect(within(table).getByText('loud: yes/no')).toBeTruthy();
  });

  it('last run shows a time element', async () => {
    const startedAt = Date.now() - 5 * 60_000;
    await renderList(
      server({ flows: [raidFlow], rows: { [FLOW_ID]: { lastRun: run({ startedAt }) } } }),
    );
    const row = await screen.findByRole('row', { name: /Raid thanks/ });
    const time = row.querySelector('time');
    expect(time?.getAttribute('dateTime')).toBe(new Date(startedAt).toISOString());
    expect(time?.textContent).toBe('5 min ago');
  });

  it('flows sort by last run, newest first', async () => {
    const now = Date.now();
    const [a, b, c] = [
      '01JAAAAAAAAAAAAAAAAAAAAAA1',
      '01JAAAAAAAAAAAAAAAAAAAAAA2',
      '01JAAAAAAAAAAAAAAAAAAAAAA3',
    ];
    await renderList(
      server({
        flows: [
          flow({ id: a, name: 'Alpha' }),
          flow({ id: b, name: 'Beta' }),
          flow({ id: c, name: 'Gamma' }),
        ],
        rows: {
          [a]: { lastRun: run({ startedAt: now - 3_600_000 }), runsToday: 9 },
          [c]: { lastRun: run({ startedAt: now - 60_000 }), runsToday: 1 },
        },
      }),
    );
    const table = await screen.findByRole('region', { name: 'Flows' });
    const order = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => ['Alpha', 'Beta', 'Gamma'].find((name) => row.textContent.includes(name)));
    await waitFor(() => {
      expect(order()).toEqual(['Alpha', 'Beta', 'Gamma']);
    });
    expect(
      within(table).getByRole('columnheader', { name: 'Name' }).getAttribute('aria-sort'),
    ).toBe('ascending');
    await userEvent.click(within(table).getByRole('button', { name: 'Last run' }));
    // Never run comes last.
    expect(order()).toEqual(['Gamma', 'Alpha', 'Beta']);
    await userEvent.click(within(table).getByRole('button', { name: 'Last run' }));
    expect(order()).toEqual(['Alpha', 'Gamma', 'Beta']);
    await userEvent.click(within(table).getByRole('button', { name: 'Today' }));
    expect(order()).toEqual(['Alpha', 'Gamma', 'Beta']);
    await userEvent.click(within(table).getByRole('button', { name: 'Name' }));
    expect(order()).toEqual(['Alpha', 'Beta', 'Gamma']);
    await userEvent.click(within(table).getByRole('button', { name: 'Name' }));
    expect(order()).toEqual(['Gamma', 'Beta', 'Alpha']);
  });

  it('shows an empty flows list with a New flow action', async () => {
    await renderList(server());
    expect(await screen.findByText('No flows yet')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'New flow' })).toHaveLength(2);
    expect(screen.getByText('No subflows yet')).toBeTruthy();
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
