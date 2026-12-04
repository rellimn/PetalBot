import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Flow } from '@petalbot/flows';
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
  value,
  type FlowsServer,
} from './flows-fixtures.ts';
import { apiError, renderApp } from './harness.tsx';

afterEach(() => {
  localStorage.clear();
});

const reply = step('rep1', 'chat.reply', { text: text('Hi!') });

async function renderFlow(state: FlowsServer) {
  const harness = await renderApp({ path: `/flows/${FLOW_ID}`, routes: flowRoutes(state) });
  await screen.findByRole('heading', { level: 1 });
  return harness;
}

async function startEditing() {
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  return screen.findByRole('textbox', { name: 'Flow name' });
}

async function rename(name: string) {
  const input = await startEditing();
  await userEvent.clear(input);
  await userEvent.type(input, name);
}

const puts = (harness: Awaited<ReturnType<typeof renderFlow>>) =>
  harness.requests.filter((r) => r.method === 'PUT' && r.path === `/api/flows/${FLOW_ID}`);

describe('Editing a flow', () => {
  it('leaves no draft when edit mode is left without changes', async () => {
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await startEditing();
    expect(localStorage.length).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(localStorage.length).toBe(0);
    expect(screen.queryByText(/You have a draft/)).toBeNull();
  });

  it('stores the draft once it differs, and removes it when the change is undone', async () => {
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await rename('Greeter!');
    expect(localStorage.length).toBe(1);
    const input = screen.getByRole('textbox', { name: 'Flow name' });
    await userEvent.clear(input);
    await userEvent.type(input, 'Greeter');
    expect(localStorage.length).toBe(0);
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
  });

  it('starts editing from a click on a line', async () => {
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await userEvent.click(screen.getByRole('button', { name: /^Text:/ }));
    expect(await screen.findByRole('textbox', { name: 'Flow name' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Reply in chat/ }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(localStorage.length).toBe(0);
  });

  it('continues a stored draft from a click on a line', async () => {
    localStorage.setItem(
      `petalbot.flow-draft.${FLOW_ID}`,
      JSON.stringify({ base: 1, flow: flow({ name: 'Draft name', blocks: [reply] }) }),
    );
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await userEvent.click(screen.getByRole('button', { name: /^Text:/ }));
    const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Flow name' });
    expect(input.value).toBe('Draft name');
  });

  it('drops a stored draft that equals the stored flow', async () => {
    localStorage.setItem(
      `petalbot.flow-draft.${FLOW_ID}`,
      JSON.stringify({ base: 1, flow: flow({ blocks: [reply] }) }),
    );
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    expect(screen.queryByText(/You have a draft/)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('Discard needs no confirm and goes back to read-only', async () => {
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await rename('Other');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(localStorage.length).toBe(0);
  });

  it('saves a draft only on Save', async () => {
    const harness = await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await rename('Hello there');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(puts(harness)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(puts(harness)).toHaveLength(1);
    expect(puts(harness)[0]?.body).toMatchObject({ id: FLOW_ID, name: 'Hello there' });
    expect(screen.getByRole('heading', { level: 1, name: 'Hello there' })).toBeTruthy();
    expect(localStorage.length).toBe(0);
  });

  it('keeps the draft across a remount', async () => {
    const state = server({ flows: [flow()] });
    await renderFlow(state);
    await rename('Draft name');
    cleanup();
    await renderFlow(state);
    expect(screen.getByText('You have a draft of this flow.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Greeter' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Continue editing' }));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Flow name' }).value).toBe(
      'Draft name',
    );
  });

  it('runs keep the stored flow while a draft exists', async () => {
    const state = server({ flows: [flow()] });
    const harness = await renderFlow(state);
    await rename('Mine');
    state.flows = [flow({ name: 'Theirs' })];
    act(() => {
      harness.socket.receive({ type: 'flows.changed' });
    });
    await waitFor(() => {
      expect(harness.requests.filter((r) => r.path === `/api/flows/${FLOW_ID}`).length).toBe(2);
    });
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Flow name' }).value).toBe('Mine');
  });

  it('asks before overwriting a newer version', async () => {
    const state = server({ flows: [flow()] });
    const harness = await renderFlow(state);
    await rename('Mine');
    state.updatedAt[FLOW_ID] = 5000;
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Overwrite the newer version?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(puts(harness)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: 'Overwrite the newer version?' })).getByRole(
        'button',
        { name: 'Overwrite' },
      ),
    );
    await screen.findByRole('button', { name: 'Edit' });
    expect(puts(harness)).toHaveLength(1);
  });

  it('warns before saving an enabled flow with errors', async () => {
    const broken: Flow = flow({ blocks: [step('tmo1', 'chat.timeout', {})] });
    const harness = await renderFlow(
      server({ flows: [broken], rows: { [FLOW_ID]: { enabled: true } } }),
    );
    await rename('Broken');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save with problems?' });
    expect(
      within(dialog).getByText('Saving switches the flow off until its problems are fixed.'),
    ).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save anyway' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(puts(harness)).toHaveLength(1);
  });

  it('asks before leaving with unsaved changes', async () => {
    const harness = await renderFlow(server({ flows: [flow()] }));
    await rename('Mine');
    await userEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(within(dialog).getByText('Your draft stays and can be continued.')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(harness.history.location.pathname).toBe(`/flows/${FLOW_ID}`);
  });

  it('leaves without asking or a draft after Edit without changes', async () => {
    const harness = await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await startEditing();
    await userEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/');
    });
    expect(screen.queryByRole('dialog', { name: 'Leave without saving?' })).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('asks before leaving while a number box holds text the flow does not have', async () => {
    const timeout = step('t1', 'chat.timeout', { viewer: value('user'), seconds: fixed(60) });
    await renderFlow(server({ flows: [flow({ blocks: [timeout] })] }));
    await startEditing();
    await userEvent.click(screen.getByRole('button', { name: /^Seconds:/ }));
    const seconds = await screen.findByRole('textbox', { name: 'Seconds' });
    await userEvent.clear(seconds);
    await userEvent.type(seconds, '12a');
    await userEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeTruthy();
  });

  it('drops ?edit from the address when edit mode is left', async () => {
    const harness = await renderApp({
      path: `/flows/${FLOW_ID}?edit=true`,
      routes: flowRoutes(server({ flows: [flow({ blocks: [reply] })] })),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }));
    await screen.findByRole('button', { name: 'Edit' });
    await waitFor(() => {
      expect(harness.history.location.search).toBe('');
    });
  });

  it('moves the focus into the flow on Edit and back to Edit on Done', async () => {
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await userEvent.click(screen.getByRole('button', { name: /^Reply in chat/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Reply in chat/ }));
    });
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }));
    });
  });

  it('puts the focus in the line that started editing', async () => {
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await userEvent.click(screen.getByRole('button', { name: /^Text:/ }));
    await screen.findByRole('button', { name: 'Done' });
    const canvas = screen.getByRole('group', { name: 'Flow' });
    const field = within(canvas).getByRole('group', { name: 'Text' });
    expect(within(field).getByRole('textbox', { name: 'Text' })).toBe(document.activeElement);
  });

  it('renames a step and changes its failure handling', async () => {
    const harness = await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    await startEditing();
    await userEvent.click(screen.getByRole('button', { name: /^Reply in chat/ }));
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Reply in chat' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Rename...' }));
    const name = screen.getByRole('textbox', { name: 'Step name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Say hi{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Say hi' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'If this fails...' }));
    const popover = await screen.findByRole('dialog', { name: 'If this fails' });
    await userEvent.selectOptions(within(popover).getByLabelText('If this fails'), 'continue');
    expect(screen.getByText('continue on fail')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(puts(harness)[0]?.body).toMatchObject({
      blocks: [{ name: 'Say hi', onFailure: { mode: 'continue' } }],
    });
  });

  it('starts editing an empty flow from Add step', async () => {
    await renderFlow(server({ flows: [flow({ blocks: [] })] }));
    await userEvent.click(screen.getByRole('button', { name: 'Add step to the flow' }));
    expect(await screen.findByRole('dialog', { name: 'Add step' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Flow name' })).toBeTruthy();
  });

  it('shows no Add step in read-only once the flow has steps', async () => {
    await renderFlow(server({ flows: [flow({ blocks: [reply] })] }));
    expect(screen.queryByRole('button', { name: 'Add step to the flow' })).toBeNull();
  });

  it('deletes a flow and its draft', async () => {
    const state = server({ flows: [flow()] });
    const harness = await renderApp({
      path: `/flows/${FLOW_ID}`,
      routes: { ...flowRoutes(state), [`DELETE /api/flows/${FLOW_ID}`]: () => undefined },
    });
    await screen.findByRole('heading', { level: 1 });
    await rename('Gone soon');
    await userEvent.click(screen.getByRole('button', { name: 'More flow actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete flow...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Greeter?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/flows');
    });
    expect(harness.requests.some((r) => r.method === 'DELETE')).toBe(true);
    expect(localStorage.length).toBe(0);
  });

  it('delete confirmed twice sends one request', async () => {
    let release: () => void = () => undefined;
    const harness = await renderApp({
      path: `/flows/${FLOW_ID}`,
      routes: {
        ...flowRoutes(server({ flows: [flow()] })),
        [`DELETE /api/flows/${FLOW_ID}`]: () =>
          new Promise<undefined>((resolve) => {
            release = () => {
              resolve(undefined);
            };
          }),
      },
    });
    await screen.findByRole('heading', { level: 1 });
    await startEditing();
    await userEvent.click(screen.getByRole('button', { name: 'More flow actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete flow...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Greeter?' });
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Delete' });
    // Both clicks before React renders the busy state (one task, as a fast double click can be).
    act(() => {
      confirm.click();
      confirm.click();
    });
    await waitFor(() => {
      expect(confirm.disabled).toBe(true);
    });
    expect(harness.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1);
    act(() => {
      release();
    });
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/flows');
    });
    expect(harness.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The deleted flow isn't asked for again (no 404 in the console).
    const after = harness.requests.slice(harness.requests.findIndex((r) => r.method === 'DELETE'));
    expect(after.some((r) => r.method === 'GET' && r.path === `/api/flows/${FLOW_ID}`)).toBe(false);
  });

  it('shows the callers instead of deleting a used subflow', async () => {
    const harness = await renderApp({
      path: `/flows/${SUBFLOW_ID}`,
      routes: flowRoutes(
        server({ flows: [flow(), subflow()], rows: { [SUBFLOW_ID]: { usedBy: [FLOW_ID] } } }),
      ),
    });
    await screen.findByRole('heading', { level: 1 });
    await startEditing();
    await userEvent.click(screen.getByRole('button', { name: 'More flow actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete flow...' }));
    const dialog = await screen.findByRole('dialog', { name: "Can't delete Thank" });
    expect(within(dialog).getByRole('link', { name: 'Greeter' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(harness.requests.some((r) => r.method === 'DELETE')).toBe(false);
  });

  it('says why a subflow in use is not deleted', async () => {
    await renderApp({
      path: `/flows/${FLOW_ID}`,
      routes: {
        ...flowRoutes(server({ flows: [flow()] })),
        [`DELETE /api/flows/${FLOW_ID}`]: () =>
          apiError(409, 'in_use', 'Used by 1 flow(s): 01JAAAAAAAAAAAAAAAAAAAAAAB'),
      },
    });
    await screen.findByRole('heading', { level: 1 });
    await startEditing();
    await userEvent.click(screen.getByRole('button', { name: 'More flow actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete flow...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Greeter?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect((await screen.findAllByText(/Used by 1 flow/)).length).toBeGreaterThan(0);
  });
});
