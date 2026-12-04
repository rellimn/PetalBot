import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Block, Flow } from '@petalbot/flows';
import { readDraft } from '../src/flows/draft.ts';
import {
  FLOW_ID,
  SUBFLOW_ID,
  catalog,
  flow,
  flowRoutes,
  raids,
  server,
  step,
  subflow,
  text,
} from './flows-fixtures.ts';
import { renderApp, type Handler } from './harness.tsx';
import type { VariableRow } from '../src/flows/api.ts';

afterEach(() => {
  localStorage.clear();
});

const ifBlock: Block = {
  id: 'if01',
  name: 'If',
  type: 'if',
  condition: { match: 'all', not: false, items: [] },
  then: [],
  else: [],
  onFailure: { mode: 'stop' },
};

/** No plugin offers a retryable step yet: this catalog pretends chat.send is one. */
const retryable = {
  ...catalog,
  steps: catalog.steps.map((s) => (s.id === 'chat.send' ? { ...s, retryable: true } : s)),
};

async function edit(
  stored: Flow,
  options: { variables?: VariableRow[]; routes?: Record<string, Handler> } = {},
) {
  const harness = await renderApp({
    path: `/flows/${stored.id}`,
    routes: {
      ...flowRoutes(server({ flows: [stored], variables: options.variables ?? [] })),
      'GET /api/flows/catalog': () => retryable,
      ...options.routes,
    },
  });
  await screen.findByRole('heading', { level: 1 });
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  await screen.findByRole('textbox', { name: 'Flow name' });
  return harness;
}

const side = () => screen.getByRole('complementary', { name: 'Selected step' });
const canvas = () => screen.getByRole('group', { name: 'Flow' });
const draftBlocks = (id = FLOW_ID) => readDraft(id)?.flow.blocks ?? [];

async function addFrom(lane: string, label: string) {
  await userEvent.click(within(canvas()).getByRole('button', { name: `Add step to ${lane}` }));
  const menu = await screen.findByRole('dialog', { name: 'Add step' });
  await userEvent.click(within(menu).getByRole('option', { name: label }));
}

describe('Adding and editing blocks', () => {
  it('offers control flow, and Set output only in subflows', async () => {
    await edit(flow());
    await userEvent.click(within(canvas()).getByRole('button', { name: 'Add step to the flow' }));
    const menu = await screen.findByRole('dialog', { name: 'Add step' });
    expect(within(menu).getByRole('option', { name: 'If' })).toBeTruthy();
    expect(within(menu).queryByRole('option', { name: 'Set output' })).toBeNull();
  });

  it('adds the step a search leaves with Enter', async () => {
    await edit(flow());
    await userEvent.click(within(canvas()).getByRole('button', { name: 'Add step to the flow' }));
    const menu = await screen.findByRole('dialog', { name: 'Add step' });
    await userEvent.type(
      within(menu).getByRole('combobox', { name: 'Search steps' }),
      'reply in{Enter}',
    );
    expect(draftBlocks()[0]).toMatchObject({
      type: 'step',
      call: { plugin: 'chat', member: 'reply' },
    });
  });

  it('offers Set output in subflows', async () => {
    await edit(subflow({ outputs: [{ name: 'said', type: 'text' }] }));
    await userEvent.click(within(canvas()).getByRole('button', { name: 'Add step to the flow' }));
    const menu = await screen.findByRole('dialog', { name: 'Add step' });
    expect(within(menu).getByRole('option', { name: 'Set output' })).toBeTruthy();
  });

  it('adds a step into the Then lane and selects it', async () => {
    await edit(flow({ blocks: [ifBlock] }));
    await addFrom('Then', 'Send chat message');
    const added = (draftBlocks()[0] as Extract<Block, { type: 'if' }>).then[0];
    expect(added).toMatchObject({ type: 'step', call: { plugin: 'chat', member: 'send' } });
    expect(within(side()).getByRole<HTMLInputElement>('textbox', { name: 'Step name' }).value).toBe(
      'Send chat message',
    );
  });

  it("labels an If's failure handling", async () => {
    await edit(flow({ blocks: [ifBlock] }));
    await userEvent.click(within(canvas()).getByRole('button', { name: /^If/ }));
    expect(within(side()).getByLabelText("If a check can't be read")).toBeTruthy();
    expect(
      within(side()).getByText(
        "A plugin value can't be read (its plugin is stopped or fails). A false check, or a missing value, goes to Else.",
      ),
    ).toBeTruthy();
    expect(within(side()).queryByLabelText('If this fails')).toBeNull();
  });

  it("Set output starts with its output's type", async () => {
    await edit(
      subflow({
        outputs: [
          { name: 'count', type: 'number' },
          { name: 'label', type: 'text' },
        ],
      }),
    );
    await addFrom('the flow', 'Set output');
    expect(draftBlocks(SUBFLOW_ID)[0]).toMatchObject({
      type: 'setOutput',
      output: 'count',
      value: { kind: 'fixed', value: 0 },
    });
    await userEvent.selectOptions(
      within(side()).getByRole('combobox', { name: 'Output' }),
      'label',
    );
    expect(draftBlocks(SUBFLOW_ID)[0]).toMatchObject({
      output: 'label',
      value: { kind: 'text', template: '' },
    });
  });

  it('sets failure handling and retry', async () => {
    await edit(flow({ blocks: [step('snd1', 'chat.send', { text: text('hi') })] }));
    await userEvent.click(within(canvas()).getByRole('button', { name: /^Send chat message/ }));
    await userEvent.selectOptions(within(side()).getByLabelText('If this fails'), 'handle');
    expect(within(canvas()).getByText('If this fails')).toBeTruthy();
    expect(
      within(canvas()).getByRole('button', { name: 'Add step to If this fails' }),
    ).toBeTruthy();
    await userEvent.selectOptions(within(side()).getByLabelText('Retry'), '2');
    expect(within(canvas()).getByText(/retry 2x/)).toBeTruthy();
    expect(draftBlocks()[0]).toMatchObject({
      onFailure: { mode: 'handle', blocks: [] },
      retry: { times: 2 },
    });
  });

  it('moves and removes blocks', async () => {
    await edit(
      flow({
        blocks: [
          step('snd1', 'chat.send', { text: text('a') }, { name: 'First' }),
          step('snd2', 'chat.send', { text: text('b') }, { name: 'Second' }),
        ],
      }),
    );
    await userEvent.click(within(canvas()).getByRole('button', { name: /^Second/ }));
    await userEvent.click(within(side()).getByRole('button', { name: 'Move up' }));
    expect(draftBlocks().map((b) => b.name)).toEqual(['Second', 'First']);
    await userEvent.click(within(side()).getByRole('button', { name: 'Remove' }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    await userEvent.click(within(side()).getByRole('button', { name: 'Remove step' }));
    expect(draftBlocks().map((b) => b.name)).toEqual(['First']);
  });

  it('keeps a draft with an unfinished name across a reload', async () => {
    await edit(flow());
    await userEvent.clear(screen.getByRole('textbox', { name: 'Flow name' }));
    expect(readDraft(FLOW_ID)?.flow.name).toBe('');
  });
});

describe('Variables from the editor', () => {
  const NEW_ID = '01JNEWVAR0000000000000000A';
  /** The fake server's variables; a created one is stored like the real server does. */
  const known = (rows: VariableRow[] = []) => {
    const variables = [...rows];
    const routes = {
      'POST /api/flows/variables': ({ body }: { body: unknown }) => {
        const variable = { ...(body as VariableRow), id: NEW_ID, resetOnLive: false };
        variables.push({ ...variable, usedBy: [], usedByPlugins: [], modsMayUse: true });
        return { variable };
      },
    };
    return { variables, routes };
  };

  async function newVariable(name: string) {
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), name);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'New variable' })).toBeNull();
    });
  }

  it('offers variables without any', async () => {
    const harness = await edit(flow(), known());
    await addFrom('the flow', 'Set variable');
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    expect(within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Scope' }).value).toBe(
      'viewer',
    );
    await newVariable('hugs');
    await waitFor(() => {
      expect(draftBlocks()[0]).toMatchObject({ type: 'setVariable', variable: NEW_ID });
    });
    expect(harness.requests.filter((r) => r.path === '/api/flows/variables')).toHaveLength(1);
    expect(screen.queryByText('The variable does not exist')).toBeNull();
  });

  it('creates a variable from a step', async () => {
    const set: Block = {
      id: 'sv01',
      name: 'Set variable',
      type: 'setVariable',
      variable: raids.id,
      value: { kind: 'fixed', value: 1 },
    };
    await edit(
      flow({ blocks: [set] }),
      known([{ ...raids, usedBy: [], usedByPlugins: [], modsMayUse: true }]),
    );
    await userEvent.click(within(canvas()).getByRole('button', { name: /^Set variable/ }));
    await userEvent.selectOptions(
      within(side()).getByRole('combobox', { name: 'Variable' }),
      'new',
    );
    await newVariable('other');
    await waitFor(() => {
      expect(draftBlocks()[0]).toMatchObject({ variable: NEW_ID });
    });
    expect(screen.getByRole('textbox', { name: 'Flow name' })).toBeTruthy();
  });

  it('defaults to global without user', async () => {
    await edit(flow({ triggers: [{ type: 'manual' }] }), known());
    await addFrom('the flow', 'Add to variable');
    const dialog = await screen.findByRole('dialog', { name: 'New variable' });
    expect(within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Scope' }).value).toBe(
      'global',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(draftBlocks()).toEqual([]);
  });
});
