import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { VariableRow } from '../src/flows/api.ts';
import { FLOW_ID, flow, flowRoutes, hugs, raids, server } from './flows-fixtures.ts';
import { apiError, enterSubmitter, modUser, renderApp, reply, type Handler } from './harness.tsx';

const greeter = flow();
let globalValue = 3;

async function renderVariables(
  options: {
    user?: typeof modUser;
    routes?: Record<string, Handler>;
    usedByPlugins?: string[];
    permissions?: Record<string, boolean>;
    /** raids is used by no flow (so it can be deleted). */
    unused?: boolean;
    /** More global variables with their values. */
    globals?: { variable: VariableRow; value: unknown }[];
  } = {},
) {
  globalValue = 3;
  const state = server({
    flows: [greeter],
    variables: [
      {
        ...raids,
        usedBy: options.unused === true ? [] : [FLOW_ID],
        usedByPlugins: options.usedByPlugins ?? [],
        modsMayUse: true,
      },
      { ...hugs, usedBy: [], usedByPlugins: [], modsMayUse: true },
      ...(options.globals ?? []).map((global) => global.variable),
    ],
  });
  const harness = await renderApp({
    path: '/variables',
    ...(options.user ? { user: options.user } : {}),
    ...(options.permissions ? { permissions: options.permissions } : {}),
    routes: {
      ...flowRoutes(state),
      [`GET /api/flows/variables/${raids.id}/values`]: () => ({
        scope: 'global',
        value: globalValue,
      }),
      [`GET /api/flows/variables/${hugs.id}/values`]: ({ url }) => ({
        scope: 'viewer',
        values: [
          {
            platform: 'twitch',
            userId: url.searchParams.get('search') === 'ann' ? 'u2' : 'u1',
            displayName: url.searchParams.get('search') === 'ann' ? 'Ann' : 'Mia',
            value: 4,
          },
        ],
      }),
      [`PUT /api/flows/variables/${raids.id}/value`]: ({ body }) => ({
        value: (body as { value: unknown }).value,
      }),
      'POST /api/flows/variables': ({ body }) => {
        const variable = { ...(body as VariableRow), id: '01JNEWVAR00000000000000000' };
        state.variables.push({ ...variable, usedBy: [], usedByPlugins: [], modsMayUse: true });
        return reply(201, { variable });
      },
      [`DELETE /api/flows/variables/${raids.id}`]: () =>
        apiError(409, 'in_use', `Used by 1 flow(s): ${FLOW_ID}`),
      ...Object.fromEntries(
        (options.globals ?? []).map((global): [string, Handler] => [
          `GET /api/flows/variables/${global.variable.id}/values`,
          () => ({ scope: 'global', value: global.value }),
        ]),
      ),
      ...options.routes,
    },
  });
  await screen.findByRole('heading', { level: 1, name: 'Variables' });
  return Object.assign(harness, { state });
}

/** The table row holding `name` (by text: role queries over 50 rows are slow under load). */
const rowOf = async (name: string): Promise<HTMLElement> => {
  const row = (await screen.findByText(name)).closest('tr');
  if (row === null) throw new Error(`no row with ${name}`);
  return row;
};

/**
 * Enter in a single-line box of a dialog form: browsers submit through the dialog's footer button
 * (associated with `form=`); user-event only looks for submit buttons inside the form, so this
 * finds that button the way a browser does and submits with it.
 */
const pressEnter = (box: HTMLElement) => {
  // No enabled button (invalid, or busy with the first Enter): a browser submits nothing either.
  const submitter = enterSubmitter(box);
  if (submitter === undefined) return;
  act(() => {
    (box as HTMLInputElement).form?.requestSubmit(submitter);
  });
};

/** Picks `item` from the row's "..." menu. */
const fromMenu = async (row: HTMLElement, name: string, item: string) => {
  await userEvent.click(within(row).getByRole('button', { name: `${name} actions` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: item }));
};

/** Opens the Edit popover of the global value of raids. */
const openRaidsValue = async () => {
  const row = await rowOf('vars.raids');
  expect(await within(row).findByText('3')).toBeTruthy();
  await userEvent.click(within(row).getByRole('button', { name: 'Change raids' }));
  const popover = await screen.findByRole('dialog', { name: 'Change raids' });
  const box = within(popover).getByRole<HTMLInputElement>('textbox', { name: 'Value' });
  return { row, popover, box };
};

describe('Variables page', () => {
  it('lists global variables with their values and users', async () => {
    await renderVariables();
    const row = await rowOf('vars.raids');
    expect(within(row).getByText('number')).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Greeter' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Global variables' })).toBeTruthy();
    expect(screen.queryByRole('row', { name: /vars.hugs/ })).toBeNull();
  });

  it('scope tabs switch with the arrow keys', async () => {
    await renderVariables();
    expect(screen.getByRole('tablist', { name: 'Scope' })).toBeTruthy();
    const global = screen.getByRole('tab', { name: 'Global' });
    expect(global.getAttribute('aria-selected')).toBe('true');
    global.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Per viewer' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(await screen.findByRole('combobox', { name: 'Variable' })).toBeTruthy();
  });

  it('global value is plain text with a Change button', async () => {
    await renderVariables();
    const row = await rowOf('vars.raids');
    expect(await within(row).findByText('3')).toBeTruthy();
    expect(within(row).queryByRole('textbox')).toBeNull();
    expect(within(row).getByRole('button', { name: 'Change raids' })).toBeTruthy();
  });

  it('Edit popover saves on Enter', async () => {
    const harness = await renderVariables();
    const { box } = await openRaidsValue();
    expect(box.value).toBe('3');
    await userEvent.clear(box);
    await userEvent.type(box, '5{Enter}');
    await waitFor(() => {
      expect(harness.requests).toContainEqual({
        method: 'PUT',
        path: `/api/flows/variables/${raids.id}/value`,
        body: { value: 5 },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Change raids' })).toBeNull();
    });
  });

  it('Edit popover shows Changed meanwhile', async () => {
    const harness = await renderVariables();
    const { popover, box } = await openRaidsValue();
    await userEvent.clear(box);
    await userEvent.type(box, '5');
    globalValue = 7;
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    expect(await within(popover).findByText('Changed to 7 meanwhile')).toBeTruthy();
    expect(box.value).toBe('5');
    await userEvent.click(within(popover).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(harness.requests.filter((r) => r.method === 'PUT').map((r) => r.body)).toEqual([
        { value: 5 },
      ]);
    });
  });

  it('Edit popover adds 1 with its + button', async () => {
    const harness = await renderVariables();
    const { popover } = await openRaidsValue();
    await userEvent.click(within(popover).getByRole('button', { name: 'Add 1' }));
    await userEvent.click(within(popover).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(harness.requests.filter((r) => r.method === 'PUT').map((r) => r.body)).toEqual([
        { value: 4 },
      ]);
    });
  });

  it('Use takes the value that changed meanwhile', async () => {
    const harness = await renderVariables();
    const { popover, box } = await openRaidsValue();
    await userEvent.clear(box);
    await userEvent.type(box, '5');
    globalValue = 7;
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    await userEvent.click(await within(popover).findByRole('button', { name: 'Use 7' }));
    expect(box.value).toBe('7');
    expect(harness.requests.some((r) => r.method === 'PUT')).toBe(false);
  });

  it('filters global variables by name', async () => {
    await renderVariables();
    await rowOf('vars.raids');
    const filter = screen.getByRole('textbox', { name: 'Filter variables' });
    await userEvent.type(filter, 'zzz');
    expect(screen.getByText('No matches')).toBeTruthy();
    expect(screen.queryByText('vars.raids')).toBeNull();
    await userEvent.clear(filter);
    await userEvent.type(filter, 'RAI');
    expect(await rowOf('vars.raids')).toBeTruthy();
  });

  it('Edit popover keeps the typed value when saving fails', async () => {
    const harness = await renderVariables({
      routes: {
        [`PUT /api/flows/variables/${raids.id}/value`]: () =>
          apiError(500, 'internal', 'Disk full'),
      },
    });
    const { popover, box } = await openRaidsValue();
    await userEvent.clear(box);
    await userEvent.type(box, '5{Enter}');
    expect(await within(popover).findByText('Saving the value failed')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Change raids' })).toBeTruthy();
    expect(box.value).toBe('5');
    expect(harness.requests.filter((r) => r.method === 'PUT')).toHaveLength(1);
  });

  it('Edit popover stays open during a save, so its failure is seen', async () => {
    let release: () => void = () => undefined;
    await renderVariables({
      routes: {
        [`PUT /api/flows/variables/${raids.id}/value`]: async () => {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return apiError(500, 'internal', 'Disk full');
        },
      },
    });
    const { popover, box } = await openRaidsValue();
    await userEvent.clear(box);
    await userEvent.type(box, '5{Enter}');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Change raids' })).toBeTruthy();
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(await within(popover).findByText('Saving the value failed')).toBeTruthy();
  });

  it('number value says Enter a number', async () => {
    const harness = await renderVariables();
    const { popover, box } = await openRaidsValue();
    await userEvent.type(box, 'a');
    expect(within(popover).getByText('Enter a number')).toBeTruthy();
    expect(within(popover).getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    await userEvent.type(box, '{Enter}');
    expect(harness.requests.some((r) => r.method === 'PUT')).toBe(false);
  });

  it('row menu edits the definition and deletes', async () => {
    const harness = await renderVariables({
      unused: true,
      routes: {
        [`DELETE /api/flows/variables/${raids.id}`]: () => {
          harness.state.variables = harness.state.variables.filter((v) => v.id !== raids.id);
          return undefined;
        },
      },
    });
    const row = await rowOf('vars.raids');
    await fromMenu(row, 'raids', 'Edit definition...');
    const dialog = await screen.findByRole('dialog', { name: 'Edit raids' });
    expect(within(dialog).getByRole('combobox', { name: 'Type' })).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await fromMenu(row, 'raids', 'Delete...');
    const confirm = await screen.findByRole('dialog', { name: 'Delete raids?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(harness.requests.some((r) => r.method === 'DELETE')).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => {
      expect(screen.queryByText('vars.raids')).toBeNull();
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Nothing asks for the deleted variable's value again (a 404 in the console).
    const deleted = harness.requests.findIndex((r) => r.method === 'DELETE');
    expect(
      harness.requests
        .slice(deleted)
        .some((r) => r.path.startsWith(`/api/flows/variables/${raids.id}/values`)),
    ).toBe(false);
  });

  it('New variable starts in the name box and asks for a name', async () => {
    const harness = await renderVariables();
    await userEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    const name = within(dialog).getByLabelText('Name');
    await waitFor(() => {
      expect(document.activeElement).toBe(name);
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(within(dialog).getByText('Enter a name')).toBeTruthy();
    expect(harness.requests.some((r) => r.method === 'POST')).toBe(false);
  });

  it('Set a value starts in the user id box', async () => {
    await renderVariables();
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    const [setValue] = await screen.findAllByRole('button', { name: 'Set a value' });
    if (setValue === undefined) throw new Error('no Set a value button');
    await userEvent.click(setValue);
    const dialog = await screen.findByRole('dialog', { name: 'Set a value' });
    await waitFor(() => {
      expect(document.activeElement).toBe(within(dialog).getByLabelText('User id'));
    });
  });

  it('delete confirmed twice sends one request', async () => {
    let release: () => void = () => undefined;
    const harness = await renderVariables({
      unused: true,
      routes: {
        [`DELETE /api/flows/variables/${raids.id}`]: () =>
          new Promise<undefined>((resolve) => {
            release = () => {
              resolve(undefined);
            };
          }),
      },
    });
    await fromMenu(await rowOf('vars.raids'), 'raids', 'Delete...');
    const dialog = await screen.findByRole('dialog', { name: 'Delete raids?' });
    const confirm = within(dialog).getByRole('button', { name: 'Delete' });
    act(() => {
      confirm.click();
      confirm.click();
    });
    act(() => {
      release();
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Delete raids?' })).toBeNull();
    });
    expect(harness.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1);
  });

  it('list failure offers Try again', async () => {
    let fail = true;
    await renderApp({
      path: '/variables',
      routes: {
        ...flowRoutes(server({ flows: [greeter], variables: [] })),
        'GET /api/flows': () =>
          fail ? apiError(500, 'internal', 'Down') : { flows: [], variables: [], problems: {} },
      },
    });
    expect(await screen.findByText("Couldn't load variables.")).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No global variables')).toBeTruthy();
  });

  it('global variables sort by value', async () => {
    const global = (id: string, name: string, type: 'number' | 'text', value: unknown) => ({
      variable: {
        ...raids,
        id,
        name,
        type,
        default: type === 'number' ? 0 : '',
        usedBy: [],
        usedByPlugins: [],
        modsMayUse: true,
      },
      value,
    });
    await renderVariables({
      globals: [
        global('01JGLOBAL00000000000000000A', 'alpha', 'number', 10),
        global('01JGLOBAL00000000000000000Z', 'zeta', 'text', 'hi'),
      ],
    });
    const table = await screen.findByRole('region', { name: 'Global variables' });
    const order = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.querySelector('td')?.textContent);
    expect(order()).toEqual(['vars.alpha', 'vars.raids', 'vars.zeta']);
    await within(table).findByText('hi');
    await within(table).findByText('10');
    await userEvent.click(within(table).getByRole('button', { name: 'Value' }));
    // Numbers numerically, then text.
    expect(order()).toEqual(['vars.raids', 'vars.alpha', 'vars.zeta']);
    expect(
      within(table).getByRole('columnheader', { name: 'Value' }).getAttribute('aria-sort'),
    ).toBe('ascending');
    await userEvent.click(within(table).getByRole('button', { name: 'Value' }));
    expect(order()).toEqual(['vars.zeta', 'vars.alpha', 'vars.raids']);
    await userEvent.click(within(table).getByRole('button', { name: 'Type' }));
    expect(order()).toEqual(['vars.alpha', 'vars.raids', 'vars.zeta']);
  });

  it('per-viewer sort asks the server with sort=value and starts at the first page', async () => {
    const viewer = (n: number) => ({
      platform: 'twitch',
      userId: `u${String(n)}`,
      displayName: `Viewer ${String(n)}`,
      value: n,
    });
    const harness = await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: ({ url }) => {
          const offset = Number(url.searchParams.get('offset') ?? 0);
          const all = Array.from({ length: 51 }, (_, n) => viewer(n));
          if (url.searchParams.get('dir') === 'desc') all.reverse();
          return { scope: 'viewer', values: all.slice(offset, offset + 50) };
        },
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await rowOf('Viewer 0');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await rowOf('Viewer 50')).toBeTruthy();
    const table = screen.getByRole('region', { name: 'Values' });
    expect(
      within(table).getByRole('columnheader', { name: 'Viewer' }).getAttribute('aria-sort'),
    ).toBe('ascending');
    await userEvent.click(within(table).getByRole('button', { name: 'Value' }));
    await waitFor(() => {
      const rows = within(screen.getByRole('region', { name: 'Values' })).getAllByRole('row');
      expect(rows[1]?.textContent).toContain('Viewer 50');
      expect(rows).toHaveLength(51);
    });
    const paths = harness.requests.map((r) => r.path);
    expect(paths.at(-1)).toBe(`/api/flows/variables/${hugs.id}/values?sort=value&dir=desc`);
    expect(paths.filter((path) => path.includes('sort=') && path.includes('offset='))).toEqual([]);
    // The table stayed while the new order loaded: the pressed header keeps the focus.
    expect(document.activeElement).toBe(
      within(screen.getByRole('region', { name: 'Values' })).getByRole('button', { name: 'Value' }),
    );
  });

  it('searches per-viewer values', async () => {
    const harness = await renderVariables();
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    expect(await rowOf('Mia')).toBeTruthy();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search viewers' }), 'ann');
    expect(await screen.findByRole('row', { name: /Ann/ }, { timeout: 2000 })).toBeTruthy();
    expect(
      harness.requests.some((r) => r.path === `/api/flows/variables/${hugs.id}/values?search=ann`),
    ).toBe(true);
  });

  it('creates a variable', async () => {
    const harness = await renderVariables();
    await userEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'wins');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(harness.requests.find((r) => r.method === 'POST')?.body).toEqual({
        name: 'wins',
        scope: 'global',
        type: 'number',
        default: 0,
        resetOnLive: false,
      });
    });
  });

  it('shows who uses a variable instead of deleting it', async () => {
    const harness = await renderVariables();
    const row = await rowOf('vars.raids');
    await fromMenu(row, 'raids', 'Delete...');
    const dialog = await screen.findByRole('dialog', { name: "Can't delete raids" });
    expect(within(dialog).getByRole('link', { name: 'Greeter' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).toBeNull();
    const close = within(dialog).getAllByRole('button', { name: 'Close' }).at(-1);
    if (close) await userEvent.click(close);
    expect(harness.requests.some((r) => r.method === 'DELETE')).toBe(false);
  });

  it('shows plugin uses next to flows', async () => {
    await renderVariables({ usedByPlugins: ['!deaths'] });
    const row = await rowOf('vars.raids');
    expect(within(row).getByRole('link', { name: 'Greeter' })).toBeTruthy();
    expect(within(row).getByText('!deaths')).toBeTruthy();
    await fromMenu(row, 'raids', 'Delete...');
    const dialog = await screen.findByRole('dialog', { name: "Can't delete raids" });
    expect(within(dialog).getByText('!deaths')).toBeTruthy();
  });

  it('warns before a type change', async () => {
    await renderVariables();
    const row = await rowOf('vars.raids');
    await fromMenu(row, 'raids', 'Edit definition...');
    const dialog = await screen.findByRole('dialog', { name: 'Edit raids' });
    expect(within(dialog).queryByText('The value resets to the default.')).toBeNull();
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Type' }), 'text');
    expect(within(dialog).getByText('The value resets to the default.')).toBeTruthy();
    expect(within(dialog).getByText('Used by: Greeter')).toBeTruthy();
  });

  it('New variable shows the vars. prefix and a fix-worded name error', async () => {
    const harness = await renderVariables();
    await userEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    expect(within(dialog).getByText('vars.')).toBeTruthy();
    expect(within(dialog).queryByText(/Flows use it as/)).toBeNull();
    await userEvent.type(within(dialog).getByLabelText('Name'), '1x');
    expect(within(dialog).getByText('Use letters and digits, starting with a letter')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(harness.requests.some((r) => r.method === 'POST')).toBe(false);
  });

  it('creates a per-viewer variable from its tab and shows it', async () => {
    await renderVariables({
      routes: {
        'GET /api/flows/variables/01JNEWVAR00000000000000000/values': () => ({
          scope: 'viewer',
          values: [],
        }),
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await userEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    expect(within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Scope' }).value).toBe(
      'viewer',
    );
    await userEvent.type(within(dialog).getByLabelText('Name'), 'wins');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Variable' }).value).toBe(
        '01JNEWVAR00000000000000000',
      );
    });
  });

  it("sets a viewer's value", async () => {
    const harness = await renderVariables({
      routes: {
        [`PUT /api/flows/variables/${hugs.id}/value`]: ({ body }) => ({
          value: (body as { value: unknown }).value,
        }),
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Set a value' }));
    const dialog = await screen.findByRole('dialog', { name: 'Set a value' });
    await userEvent.type(within(dialog).getByLabelText('User id'), 'u9');
    await userEvent.type(within(dialog).getByLabelText('Display name'), 'Zoe');
    await userEvent.clear(within(dialog).getByLabelText('Value'));
    await userEvent.type(within(dialog).getByLabelText('Value'), '5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(harness.requests).toContainEqual({
        method: 'PUT',
        path: `/api/flows/variables/${hugs.id}/value`,
        body: { value: 5, viewer: { platform: 'twitch', userId: 'u9', displayName: 'Zoe' } },
      });
    });
  });

  it('variables are read-only for mods without Edit variables, even with Edit flows', async () => {
    await renderVariables({ user: modUser, permissions: { 'core.editFlows': true } });
    const row = await rowOf('vars.raids');
    expect(screen.getByText("Mods can't edit variables.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About editing variables' })).toBeTruthy();
    expect(await within(row).findByText('3')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Change raids' })).toBeNull();
    expect(within(row).queryByRole('button', { name: 'raids actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New variable' })).toBeNull();
  });

  it('updates when flows change values', async () => {
    const harness = await renderVariables();
    const row = await rowOf('vars.raids');
    expect(await within(row).findByText('3')).toBeTruthy();
    globalValue = 9;
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    expect(await within(row).findByText('9')).toBeTruthy();
  });
  it('refreshes every loaded page in place when the values change', async () => {
    let shifted = false;
    const viewer = (n: number) => ({
      platform: 'twitch',
      userId: `u${String(n)}`,
      displayName: `Viewer ${String(n)}`,
      value: n,
    });
    const harness = await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: ({ url }) => {
          const offset = Number(url.searchParams.get('offset') ?? 0);
          const all = Array.from({ length: 51 }, (_, n) => viewer(shifted ? 50 - n : n));
          return { scope: 'viewer', values: all.slice(offset, offset + 50) };
        },
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await rowOf('Viewer 0');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await rowOf('Viewer 50')).toBeTruthy();
    shifted = true;
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    await waitFor(() => {
      const rows = within(screen.getByRole('region', { name: 'Values' })).getAllByRole('row');
      // The header, then the refreshed first page (Viewer 50 first) and the refreshed second one.
      expect(rows[1]?.textContent).toContain('Viewer 50');
      expect(rows.at(-1)?.textContent).toContain('Viewer 0');
    });
    expect(screen.getAllByText('Viewer 50')).toHaveLength(1);
  });
  it('an open Edit popover on a later page survives a values refresh', async () => {
    let bump = 0;
    const viewer = (n: number) => ({
      platform: 'twitch',
      userId: `u${String(n)}`,
      displayName: `Viewer ${String(n)}`,
      value: n + bump,
    });
    const harness = await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: ({ url }) => {
          const offset = Number(url.searchParams.get('offset') ?? 0);
          const all = Array.from({ length: 60 }, (_, n) => viewer(n));
          return { scope: 'viewer', values: all.slice(offset, offset + 50) };
        },
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await rowOf('Viewer 0');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    const row = await rowOf('Viewer 55');
    await userEvent.click(within(row).getByRole('button', { name: "Change Viewer 55's hugs" }));
    const box = await screen.findByLabelText('Value');
    await userEvent.clear(box);
    await userEvent.type(box, '99');
    bump = 1;
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    expect(await screen.findByText('Changed to 56 meanwhile')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Value').value).toBe('99');
  });
  it('a page that loads after the search changed stays out of the new list', async () => {
    let release: () => void = () => undefined;
    const viewer = (n: number, name: string) => ({
      platform: 'twitch',
      userId: `${name}${String(n)}`,
      displayName: `${name} ${String(n)}`,
      value: n,
    });
    await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: async ({ url }) => {
          const offset = Number(url.searchParams.get('offset') ?? 0);
          if (url.searchParams.get('search') === 'ann') {
            return { scope: 'viewer', values: [viewer(1, 'Ann')] };
          }
          if (offset > 0) {
            await new Promise<void>((resolve) => {
              release = resolve;
            });
          }
          const all = Array.from({ length: 60 }, (_, n) => viewer(n, 'Viewer'));
          return { scope: 'viewer', values: all.slice(offset, offset + 50) };
        },
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await rowOf('Viewer 0');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await userEvent.type(screen.getByLabelText('Search viewers'), 'ann');
    expect(await rowOf('Ann 1')).toBeTruthy();
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText('Viewer 55')).toBeNull();
    expect(screen.getByText('Ann 1')).toBeTruthy();
  });
  it('a failed refresh keeps the loaded values', async () => {
    let fail = false;
    const harness = await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: () =>
          fail
            ? apiError(500, 'internal', 'Down')
            : {
                scope: 'viewer',
                values: [{ platform: 'twitch', userId: 'u1', displayName: 'Mia', value: 4 }],
              },
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await rowOf('Mia');
    fail = true;
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText('Mia')).toBeTruthy();
    expect(screen.queryByText("Couldn't load values.")).toBeNull();
  });
  it('a global value that failed to load shows a dash and no Change button', async () => {
    await renderVariables({
      routes: {
        [`GET /api/flows/variables/${raids.id}/values`]: () => apiError(500, 'internal', 'Down'),
      },
    });
    const row = await rowOf('vars.raids');
    expect(await within(row).findByTitle("Couldn't load the value")).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Change raids' })).toBeNull();
  });
  it('keeps a page loaded right after opening while the search stays the same', async () => {
    const viewer = (n: number) => ({
      platform: 'twitch',
      userId: `u${String(n)}`,
      displayName: `Viewer ${String(n)}`,
      value: n,
    });
    await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: ({ url }) => {
          const offset = Number(url.searchParams.get('offset') ?? 0);
          const all = Array.from({ length: 51 }, (_, n) => viewer(n));
          return { scope: 'viewer', values: all.slice(offset, offset + 50) };
        },
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await rowOf('Viewer 0');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await rowOf('Viewer 50');
    // Past the search box's debounce: the unchanged search must not drop the loaded page.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByText('Viewer 50')).toBeTruthy();
  });
});

describe('Variables dialogs', () => {
  it('Enter in New variable creates it once', async () => {
    let release: () => void = () => undefined;
    const harness = await renderVariables({
      routes: {
        'POST /api/flows/variables': async ({ body }) => {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return reply(201, {
            variable: { ...(body as object), id: '01JNEWVAR00000000000000000' },
          });
        },
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    const name = within(dialog).getByLabelText('Name');
    await userEvent.type(name, 'wins');
    pressEnter(name);
    pressEnter(name);
    await waitFor(() => {
      expect(harness.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    });
    act(() => {
      release();
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'New variable' })).toBeNull();
    });
    expect(harness.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
  });

  it('New variable default number says Enter a number', async () => {
    const harness = await renderVariables();
    await userEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'wins');
    await userEvent.type(within(dialog).getByLabelText('Default'), 'x');
    expect(within(dialog).getByText('Enter a number')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Create' })).toHaveProperty('disabled', true);
    pressEnter(within(dialog).getByLabelText('Name'));
    expect(harness.requests.some((r) => r.method === 'POST')).toBe(false);
  });

  it('New variable: a failed permission save then Save again updates instead of creating twice', async () => {
    let modsFail = true;
    const created = '01JNEWVAR00000000000000000';
    const harness = await renderVariables({
      routes: {
        [`PUT /api/flows/variables/${created}`]: ({ body }) => ({
          variable: { ...(body as object), id: created },
        }),
        [`PUT /api/flows/variables/${created}/mods`]: ({ body }) =>
          modsFail ? apiError(500, 'internal', 'Down') : body,
        [`GET /api/flows/variables/${created}/values`]: () => ({ scope: 'global', value: 0 }),
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'wins');
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Mods may use this from widgets' }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(await screen.findAllByText('Saving the variable failed')).not.toHaveLength(0);
    expect(screen.getByRole('dialog', { name: 'New variable' })).toBeTruthy();
    // The variable exists now: its scope can't change any more.
    expect(within(dialog).getByLabelText('Scope')).toHaveProperty('disabled', true);
    modsFail = false;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'New variable' })).toBeNull();
    });
    const writes = harness.requests
      .filter((r) => r.method !== 'GET')
      .map((r) => `${r.method} ${r.path}`);
    expect(writes).toEqual([
      'POST /api/flows/variables',
      `PUT /api/flows/variables/${created}/mods`,
      `PUT /api/flows/variables/${created}`,
      `PUT /api/flows/variables/${created}/mods`,
    ]);
  });

  it('Set a value submits on Enter', async () => {
    const harness = await renderVariables({
      routes: {
        [`PUT /api/flows/variables/${hugs.id}/value`]: ({ body }) => ({
          value: (body as { value: unknown }).value,
        }),
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    const [setValue] = await screen.findAllByRole('button', { name: 'Set a value' });
    if (setValue === undefined) throw new Error('no Set a value button');
    await userEvent.click(setValue);
    const dialog = await screen.findByRole('dialog', { name: 'Set a value' });
    expect(within(dialog).getByText('vars.hugs for one viewer.')).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText('User id'), 'u9');
    const value = within(dialog).getByLabelText('Value');
    await userEvent.clear(value);
    await userEvent.type(value, '5');
    pressEnter(value);
    await waitFor(() => {
      expect(harness.requests).toContainEqual({
        method: 'PUT',
        path: `/api/flows/variables/${hugs.id}/value`,
        body: { value: 5, viewer: { platform: 'twitch', userId: 'u9' } },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Set a value' })).toBeNull();
    });
  });
});

describe('Variables page, per viewer states', () => {
  const viewer = (n: number) => ({
    platform: 'twitch',
    userId: `u${String(n)}`,
    displayName: `Viewer ${String(n)}`,
    value: n,
  });

  it('per viewer search without matches says No matches', async () => {
    await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: ({ url }) => ({
          scope: 'viewer',
          values: url.searchParams.get('search') === 'zz' ? [] : [viewer(1)],
        }),
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await rowOf('Viewer 1');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search viewers' }), 'zz');
    expect(await screen.findByText('No matches', {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.getByText('No viewer matches "zz".')).toBeTruthy();
    expect(screen.queryByText('No values yet')).toBeNull();
  });

  it('failed per viewer values show Try again, not No values yet', async () => {
    let fail = true;
    await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: () =>
          fail ? apiError(500, 'internal', 'Down') : { scope: 'viewer', values: [viewer(1)] },
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    expect(await screen.findByText("Couldn't load values.")).toBeTruthy();
    expect(screen.queryByText('No values yet')).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await rowOf('Viewer 1')).toBeTruthy();
  });

  it('failed Load more keeps the rows and retries the same offset', async () => {
    let failMore = true;
    const harness = await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: ({ url }) => {
          const offset = Number(url.searchParams.get('offset') ?? 0);
          if (offset > 0 && failMore) return apiError(500, 'internal', 'Down');
          const all = Array.from({ length: 60 }, (_, n) => viewer(n));
          return { scope: 'viewer', values: all.slice(offset, offset + 50) };
        },
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    await rowOf('Viewer 0');
    expect(screen.getByRole('region', { name: 'Values' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText("Couldn't load more values.")).toBeTruthy();
    expect(screen.getByText('Viewer 49')).toBeTruthy();
    failMore = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await rowOf('Viewer 59')).toBeTruthy();
    const offsets = harness.requests
      .filter((r) => r.path.startsWith(`/api/flows/variables/${hugs.id}/values`))
      .map((r) => new URLSearchParams(r.path.split('?')[1] ?? '').get('offset'))
      .filter((offset) => offset !== null);
    expect(offsets).toEqual(['50', '50']);
    expect(screen.queryByText("Couldn't load more values.")).toBeNull();
  });

  it('empty per viewer values offer Set a value', async () => {
    await renderVariables({
      routes: {
        [`GET /api/flows/variables/${hugs.id}/values`]: () => ({ scope: 'viewer', values: [] }),
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    expect(await screen.findByText('No values yet')).toBeTruthy();
    expect(screen.getByText('Values appear when flows set them for viewers.')).toBeTruthy();
    // One in the toolbar, one in the empty state.
    expect(screen.getAllByRole('button', { name: 'Set a value' })).toHaveLength(2);
  });

  it('per viewer values are edited through the Change popover', async () => {
    const harness = await renderVariables({
      routes: {
        [`PUT /api/flows/variables/${hugs.id}/value`]: ({ body }) => ({
          value: (body as { value: unknown }).value,
        }),
      },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    const row = await rowOf('Mia');
    await userEvent.click(within(row).getByRole('button', { name: "Change Mia's hugs" }));
    const popover = await screen.findByRole('dialog', { name: "Change Mia's hugs" });
    const box = within(popover).getByRole('textbox', { name: 'Value' });
    await userEvent.clear(box);
    await userEvent.type(box, '6{Enter}');
    await waitFor(() => {
      expect(harness.requests).toContainEqual({
        method: 'PUT',
        path: `/api/flows/variables/${hugs.id}/value`,
        body: { value: 6, viewer: { platform: 'twitch', userId: 'u1', displayName: 'Mia' } },
      });
    });
  });
});

describe('Variables page, mods switch', () => {
  it('edits the mods switch in the variable dialog', async () => {
    const harness = await renderVariables({
      routes: {
        [`PUT /api/flows/variables/${raids.id}`]: ({ body }) => ({
          variable: { ...(body as object), id: raids.id },
        }),
        [`PUT /api/flows/variables/${raids.id}/mods`]: ({ body }) => body,
      },
    });
    const row = await rowOf('vars.raids');
    await fromMenu(row, 'raids', 'Edit definition...');
    const dialog = await screen.findByRole('dialog', { name: 'Edit raids' });
    const box = within(dialog).getByRole<HTMLInputElement>('checkbox', {
      name: 'Mods may use this from widgets',
    });
    expect(box.checked).toBe(true);
    await userEvent.click(box);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(harness.requests.map((r) => `${r.method} ${r.path}`)).toContain(
        `PUT /api/flows/variables/${raids.id}/mods`,
      );
    });
    const writes = harness.requests.filter((r) => r.method === 'PUT');
    expect(writes.map((r) => r.path)).toEqual([
      `/api/flows/variables/${raids.id}`,
      `/api/flows/variables/${raids.id}/mods`,
    ]);
    expect(writes[1]?.body).toEqual({ modsMayUse: false });
  });

  it('starts new variables with the mods switch on', async () => {
    await renderVariables();
    await userEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    expect(
      within(dialog).getByRole<HTMLInputElement>('checkbox', {
        name: 'Mods may use this from widgets',
      }).checked,
    ).toBe(true);
  });

  it('shows the mods switch disabled to mods', async () => {
    await renderVariables({
      user: modUser,
      permissions: { 'core.editVariables': true },
    });
    const row = await rowOf('vars.raids');
    await fromMenu(row, 'raids', 'Edit definition...');
    const dialog = await screen.findByRole('dialog', { name: 'Edit raids' });
    expect(
      within(dialog).getByRole('checkbox', { name: 'Mods may use this from widgets' }),
    ).toHaveProperty('disabled', true);
  });
});
