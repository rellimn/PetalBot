import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FLOW_ID, flow, flowRoutes, hugs, raids, server } from './flows-fixtures.ts';
import { apiError, modUser, renderApp, reply, type Handler } from './harness.tsx';

const greeter = flow();
let globalValue = 3;

async function renderVariables(
  options: { user?: typeof modUser; routes?: Record<string, Handler> } = {},
) {
  globalValue = 3;
  const state = server({
    flows: [greeter],
    variables: [
      { ...raids, usedBy: [FLOW_ID] },
      { ...hugs, usedBy: [] },
    ],
  });
  const harness = await renderApp({
    path: '/variables',
    ...(options.user ? { user: options.user } : {}),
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
      'POST /api/flows/variables': ({ body }) =>
        reply(201, { variable: { ...(body as object), id: '01JNEWVAR00000000000000000' } }),
      [`DELETE /api/flows/variables/${raids.id}`]: () =>
        apiError(409, 'in_use', `Used by 1 flow(s): ${FLOW_ID}`),
      ...options.routes,
    },
  });
  await screen.findByRole('heading', { level: 1, name: 'Variables' });
  return harness;
}

/** The table row holding `name` (by text: role queries over 50 rows are slow under load). */
const rowOf = async (name: string): Promise<HTMLElement> => {
  const row = (await screen.findByText(name)).closest('tr');
  if (row === null) throw new Error(`no row with ${name}`);
  return row;
};

describe('Variables page', () => {
  it('lists global variables with their values and users', async () => {
    await renderVariables();
    const row = await rowOf('vars.raids');
    expect(within(row).getByText('number')).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Greeter' })).toBeTruthy();
    await waitFor(() => {
      expect(
        within(row).getByRole<HTMLInputElement>('spinbutton', { name: 'raids value' }).value,
      ).toBe('3');
    });
    expect(screen.queryByRole('row', { name: /vars.hugs/ })).toBeNull();
  });

  it('edits a global value', async () => {
    const harness = await renderVariables();
    const row = await rowOf('vars.raids');
    const input = await within(row).findByRole('spinbutton', { name: 'raids value' });
    await waitFor(() => {
      expect((input as HTMLInputElement).value).toBe('3');
    });
    await userEvent.clear(input);
    await userEvent.type(input, '5{Enter}');
    await waitFor(() => {
      expect(harness.requests).toContainEqual({
        method: 'PUT',
        path: `/api/flows/variables/${raids.id}/value`,
        body: { value: 5 },
      });
    });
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

  it("explains why a variable can't be deleted", async () => {
    await renderVariables();
    const row = await rowOf('vars.raids');
    await userEvent.click(within(row).getByRole('button', { name: 'Delete raids' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete raids?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Used by: Greeter')).toBeTruthy();
  });

  it('variables are read-only for view-only mods', async () => {
    await renderVariables({ user: modUser });
    const row = await rowOf('vars.raids');
    expect(await within(row).findByText('3')).toBeTruthy();
    expect(within(row).queryByRole('spinbutton')).toBeNull();
    expect(within(row).queryByRole('button', { name: 'Delete raids' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New variable' })).toBeNull();
  });

  it('updates when flows change values', async () => {
    const harness = await renderVariables();
    const row = await rowOf('vars.raids');
    const input = await within(row).findByRole<HTMLInputElement>('spinbutton', {
      name: 'raids value',
    });
    await waitFor(() => {
      expect(input.value).toBe('3');
    });
    globalValue = 9;
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    await waitFor(() => {
      expect(input.value).toBe('9');
    });
  });
  it('drops loaded pages when the values change', async () => {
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
      expect(screen.getAllByText('Viewer 50')).toHaveLength(1);
      expect(screen.queryByText('Viewer 0')).toBeNull();
    });
  });
  it('writes nothing when a number is cleared', async () => {
    const harness = await renderVariables();
    const row = await rowOf('vars.raids');
    const input = await within(row).findByRole<HTMLInputElement>('spinbutton', {
      name: 'raids value',
    });
    await waitFor(() => {
      expect(input.value).toBe('3');
    });
    await userEvent.clear(input);
    await userEvent.tab();
    expect(harness.requests.some((r) => r.method === 'PUT')).toBe(false);
    expect(input.value).toBe('3');
  });
});
