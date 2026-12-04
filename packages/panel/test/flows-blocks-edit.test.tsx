import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Block, Flow } from '@petalbot/flows';
import { readDraft } from '../src/flows/draft.ts';
import {
  FLOW_ID,
  SUBFLOW_ID,
  catalog,
  fixed,
  flow,
  flowRoutes,
  raids,
  server,
  step,
  subflow,
  text,
  value,
} from './flows-fixtures.ts';
import { renderApp, type Handler } from './harness.tsx';
import type { VariableRow } from '../src/flows/api.ts';
import { typeInPillField } from './pill-field.ts';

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

/** Picks a trigger from the trigger menu a button opens. */
async function pickTrigger(button: HTMLElement, menuName: string, label: string) {
  await userEvent.click(button);
  const menu = await screen.findByRole('dialog', { name: menuName });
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

  it('compares times in the instance zone', async () => {
    const timed: Block = {
      ...ifBlock,
      condition: {
        match: 'all',
        not: false,
        items: [
          {
            left: value('now'),
            op: 'lessThan',
            right: fixed(Date.UTC(2026, 9, 30, 17, 0)),
            not: false,
          },
        ],
      },
    };
    await edit(flow({ blocks: [timed] }), {
      routes: { 'GET /api/admin/settings': () => ({ timeZone: 'Europe/Berlin' }) },
    });
    await userEvent.click(within(canvas()).getByRole('button', { name: /^If/ }));
    const check = within(side()).getByRole('group', { name: 'Check 1' });
    const operator = within(check).getByRole<HTMLSelectElement>('combobox', { name: 'Operator' });
    expect([...operator.options].map((option) => option.text)).toContain('is before');
    expect([...operator.options].map((option) => option.text)).toContain('is after');
    const input = await waitFor(() => {
      const found = check.querySelector<HTMLInputElement>('input[type="datetime-local"]');
      if (found === null) throw new Error('no time input');
      return found;
    });
    await waitFor(() => {
      expect(input.value).toBe('2026-10-30T18:00');
    });
    fireEvent.change(input, { target: { value: '2026-10-31T09:15' } });
    await waitFor(() => {
      const condition = (draftBlocks()[0] as Extract<Block, { type: 'if' }>).condition;
      expect(condition.items[0]).toMatchObject({ right: fixed(Date.UTC(2026, 9, 31, 8, 15)) });
    });
  });

  it('creates a filter value from the trigger dropdown', async () => {
    const item = {
      type: {
        kind: 'text',
        choice: 'x.items',
        create: { rpc: 'x.create', label: 'item' },
      },
      optional: false,
      label: 'Item',
    } as const;
    const withCreate = {
      ...retryable,
      triggers: [
        ...retryable.triggers,
        {
          id: 'x.used',
          plugin: 'x',
          member: 'used',
          major: 1,
          label: 'Item used',
          root: 'used',
          payload: { kind: 'object', fields: { item } },
          hasUser: false,
          hasConnection: false,
          filter: { item },
        },
      ],
      plugins: [...retryable.plugins, { id: 'x', name: 'X', version: '1.0.0', running: true }],
    };
    const harness = await edit(
      flow({ triggers: [{ type: 'event', event: 'x.used', major: 1, filter: {} }] }),
      { routes: { 'GET /api/flows/catalog': () => withCreate } },
    );
    await userEvent.click(within(canvas()).getByRole('button', { name: /^Item used/ }));
    await userEvent.selectOptions(
      within(side()).getByRole('combobox', { name: 'Item is' }),
      '+ New item...',
    );
    const dialog = await screen.findByRole('dialog', { name: 'New item' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'hydrate');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(harness.socket.ofType('rpc').some((m) => m.name === 'x.create')).toBe(true);
    });
    expect(harness.socket.ofType('rpc').find((m) => m.name === 'x.create')?.input).toEqual({
      name: 'hydrate',
    });
    act(() => {
      harness.socket.answer('rpc', { ok: true, value: 'c1' }, (m) => m.name === 'x.create');
    });
    await waitFor(() => {
      expect(readDraft(FLOW_ID)?.flow.triggers[0]).toMatchObject({ filter: { item: 'c1' } });
    });
    expect(screen.queryByRole('dialog', { name: 'New item' })).toBeNull();
  });

  it('edits If checks', async () => {
    await edit(flow({ blocks: [ifBlock] }));
    await userEvent.click(within(canvas()).getByRole('button', { name: /^If/ }));
    await userEvent.selectOptions(within(side()).getByRole('combobox', { name: 'Match' }), 'any');
    await userEvent.click(within(side()).getByRole('button', { name: 'Add check' }));
    const check = within(side()).getByRole('group', { name: 'Check 1' });
    await userEvent.click(within(check).getByRole('button', { name: 'Check 1: choose a value' }));
    let picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'Text' }));
    await userEvent.selectOptions(
      within(check).getByRole('combobox', { name: 'Operator' }),
      'startsWith',
    );
    typeInPillField(within(check).getByRole('textbox', { name: 'compare with' }), '!so');
    await waitFor(() => {
      expect((draftBlocks()[0] as Extract<Block, { type: 'if' }>).condition).toEqual({
        match: 'any',
        not: false,
        items: [
          {
            left: { kind: 'value', expr: 'message.text', ifMissing: 'stop' },
            op: 'startsWith',
            right: { kind: 'text', template: '!so' },
            not: false,
          },
        ],
      });
    });
    await userEvent.click(within(check).getByRole('button', { name: 'Check 1: choose a value' }));
    picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'Timestamp' }));
    const operators = within(check).getByRole<HTMLSelectElement>('combobox', { name: 'Operator' });
    expect([...operators.options].map((o) => o.textContent)).toContain('is at least');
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

  it('changes the trigger and reports what no longer fits', async () => {
    await edit(flow({ blocks: [step('rep1', 'chat.reply', { text: text('hi') })] }));
    await userEvent.click(within(canvas()).getByRole('button', { name: /^Chat message/ }));
    await pickTrigger(
      within(side()).getByRole('button', { name: /^Starts when: / }),
      'Starts when',
      'Raid',
    );
    expect(readDraft(FLOW_ID)?.flow.triggers[0]).toEqual({
      type: 'event',
      event: 'stream.raid',
      major: 2,
      filter: {},
    });
    const reply = within(canvas())
      .getByRole('button', { name: /^Reply in chat/ })
      .closest('[data-block]');
    expect(reply?.querySelector('[data-severity="error"]')).not.toBeNull();
  });

  it('adds and removes a trigger', async () => {
    await edit(flow());
    await userEvent.click(within(canvas()).getByRole('button', { name: /^Chat message/ }));
    await pickTrigger(
      within(side()).getByRole('button', { name: 'Add trigger' }),
      'Add trigger',
      'Raid',
    );
    expect(within(canvas()).getByRole('button', { name: /^Chat message, or Raid/ })).toBeTruthy();
    expect(readDraft(FLOW_ID)?.flow.triggers).toHaveLength(2);
    await userEvent.click(within(canvas()).getByRole('button', { name: 'Trigger 2: Raid' }));
    await userEvent.click(within(side()).getByRole('button', { name: 'Remove trigger' }));
    // Back to the stored flow: the draft is no longer stored.
    expect(readDraft(FLOW_ID)).toBeUndefined();
    expect(within(canvas()).getByRole('button', { name: 'Chat message' })).toBeTruthy();
    expect(within(side()).queryByRole('button', { name: 'Remove trigger' })).toBeNull();
  });

  it('keeps checks on trigger.entry pointing at the same trigger after a removal', async () => {
    const entry = (n: number) => ({
      left: value('trigger.entry'),
      op: 'equals' as const,
      right: fixed(n),
      not: false,
    });
    await edit(
      flow({
        triggers: [
          { type: 'event', event: 'chat.message', major: 4, filter: {} },
          { type: 'event', event: 'stream.raid', major: 2, filter: {} },
          { type: 'event', event: 'stream.follow', major: 2, filter: {} },
        ],
        blocks: [
          {
            id: 'if01',
            name: 'If',
            type: 'if',
            condition: { match: 'any', not: false, items: [entry(3)] },
            then: [],
            else: [],
            onFailure: { mode: 'stop' },
          },
        ],
      }),
    );
    await userEvent.click(within(canvas()).getByRole('button', { name: 'Trigger 2: Raid' }));
    await userEvent.click(within(side()).getByRole('button', { name: 'Remove trigger' }));
    const block = readDraft(FLOW_ID)?.flow.blocks[0] as Extract<Block, { type: 'if' }>;
    expect(block.condition.items).toEqual([entry(2)]);
  });

  it('edits Only when', async () => {
    await edit(flow());
    await userEvent.click(within(canvas()).getByRole('button', { name: /^Chat message/ }));
    const onlyWhen = within(side()).getByRole('region', { name: 'Only when' });
    await userEvent.click(within(onlyWhen).getByRole('button', { name: 'Add check' }));
    const check = within(onlyWhen).getByRole('group', { name: 'Check 1' });
    await userEvent.click(within(check).getByRole('button', { name: 'Check 1: choose a value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    expect(within(picker).queryByRole('group', { name: 'Stream' })).toBeNull();
    expect(within(picker).queryByRole('group', { name: 'Earlier Steps' })).toBeNull();
    await userEvent.click(within(picker).getByRole('option', { name: 'Text' }));
    await userEvent.selectOptions(
      within(check).getByRole('combobox', { name: 'Operator' }),
      'contains',
    );
    typeInPillField(within(check).getByRole('textbox', { name: 'compare with' }), '!hi');
    await waitFor(() => {
      const trigger = readDraft(FLOW_ID)?.flow.triggers[0];
      expect(trigger?.type === 'event' && trigger.onlyWhen).toEqual({
        match: 'all',
        not: false,
        items: [
          {
            left: { kind: 'value', expr: 'message.text', ifMissing: 'stop' },
            op: 'contains',
            right: { kind: 'text', template: '!hi' },
            not: false,
          },
        ],
      });
    });
  });

  it("keeps a variable trigger's Only when when its variable changes", async () => {
    const onlyWhen = {
      match: 'all' as const,
      not: false,
      items: [
        {
          left: { kind: 'value' as const, expr: 'change.value', ifMissing: 'stop' as const },
          op: 'atLeast' as const,
          right: { kind: 'fixed' as const, value: 10 },
          not: false,
        },
      ],
    };
    const other = { ...raids, id: '01JEEEEEEEEEEEEEEEEEEEEEEE', name: 'wins' };
    await edit(flow({ triggers: [{ type: 'variable', variable: raids.id, onlyWhen }] }), {
      variables: [
        { ...raids, usedBy: [], usedByPlugins: [], modsMayUse: true },
        { ...other, usedBy: [], usedByPlugins: [], modsMayUse: true },
      ],
    });
    await userEvent.click(within(canvas()).getByRole('button', { name: 'vars.raids changed' }));
    await userEvent.selectOptions(
      within(side()).getByRole('combobox', { name: 'Variable' }),
      other.id,
    );
    expect(readDraft(FLOW_ID)?.flow.triggers[0]).toMatchObject({
      type: 'variable',
      variable: other.id,
      onlyWhen,
    });
  });

  it('edits subflow inputs', async () => {
    await edit(subflow());
    await userEvent.click(within(canvas()).getByRole('button', { name: /^Inputs/ }));
    await userEvent.click(within(side()).getByRole('button', { name: 'Add input' }));
    const name = within(side()).getByRole('textbox', { name: 'Input 1 name' });
    await userEvent.clear(name);
    await userEvent.type(name, '1x');
    expect(within(side()).getByText('Start with a letter; letters and digits only.')).toBeTruthy();
    await userEvent.clear(name);
    await userEvent.type(name, 'amount');
    await userEvent.selectOptions(
      within(side()).getByRole('combobox', { name: 'Input 1 type' }),
      'number',
    );
    expect(readDraft(SUBFLOW_ID)?.flow.inputs).toEqual([{ name: 'amount', type: 'number' }]);
    await addFrom('the flow', 'Send chat message');
    await userEvent.click(within(side()).getByRole('button', { name: 'Insert value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    const inputs = within(picker).getByRole('group', { name: 'Inputs' });
    expect(within(inputs).getByRole('option', { name: 'Amount' })).toBeTruthy();
  });

  it('keeps a draft with an unfinished name across a reload', async () => {
    await edit(flow());
    await userEvent.clear(screen.getByRole('textbox', { name: 'Flow name' }));
    expect(readDraft(FLOW_ID)?.flow.name).toBe('');
  });
  it('keeps each check its own text after removing one', async () => {
    const check = (word: string) => ({
      left: { kind: 'value' as const, expr: 'message.text', ifMissing: 'stop' as const },
      op: 'equals' as const,
      right: { kind: 'text' as const, template: word },
      not: false,
    });
    await edit(
      flow({
        blocks: [
          {
            ...ifBlock,
            condition: { match: 'any', not: false, items: [check('!so'), check('!hug')] },
          },
        ],
      }),
    );
    await userEvent.click(within(canvas()).getByRole('button', { name: /^If/ }));
    await userEvent.click(within(side()).getByRole('button', { name: 'Remove check 1' }));
    const remaining = within(side()).getByRole('group', { name: 'Check 1' });
    expect(within(remaining).getByRole('textbox', { name: 'compare with' }).textContent).toBe(
      '!hug',
    );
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
