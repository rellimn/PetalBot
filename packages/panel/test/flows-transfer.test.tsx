import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FLOW_ID,
  RAIDS_ID,
  flow,
  flowRoutes,
  raids,
  server,
  step,
  text,
} from './flows-fixtures.ts';
import { renderApp, type Handler } from './harness.tsx';

const greeter = flow({ blocks: [step('rep1', 'chat.reply', { text: text('Hi!') })] });
const exported = {
  format: 'petalbot-flows',
  version: 1,
  flows: [greeter],
  variables: [],
};

let created: string[] = [];

beforeEach(() => {
  created = [];
  URL.createObjectURL = vi.fn(() => {
    created.push('blob:1');
    return 'blob:1';
  });
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function renderList(routes: Record<string, Handler> = {}) {
  const harness = await renderApp({
    path: '/flows',
    routes: {
      ...flowRoutes(
        server({
          flows: [greeter],
          variables: [{ ...raids, usedBy: [], usedByPlugins: [], modsMayUse: true }],
        }),
      ),
      'POST /api/flows/export': () => exported,
      ...routes,
    },
  });
  await screen.findByRole('row', { name: /Greeter/ });
  return harness;
}

const fileOf = (content: string) => new File([content], 'flows.json', { type: 'application/json' });

/** Picks `item` from the page header's "More flow actions" menu. */
const fromMore = async (item: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'More flow actions' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: item }));
};

describe('Export and import', () => {
  it('exports the selected flows', async () => {
    const harness = await renderList();
    await fromMore('Export...');
    const dialog = await screen.findByRole('dialog', { name: 'Export flows' });
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Greeter' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
    await waitFor(() => {
      expect(created).toHaveLength(1);
    });
    expect(harness.requests.find((r) => r.path === '/api/flows/export')?.body).toEqual({
      flows: [FLOW_ID],
      variables: [],
    });
  });

  it('imports a file without missing references', async () => {
    const harness = await renderList({
      'POST /api/flows/import': () => ({ created: { flows: ['x'], variables: [] } }),
    });
    await fromMore('Import...');
    const dialog = await screen.findByRole('dialog', { name: 'Import flows' });
    await userEvent.upload(
      within(dialog).getByLabelText('Flow file'),
      fileOf(JSON.stringify(exported)),
    );
    expect(await screen.findByText('Imported 1 flow and 0 variables (switched off)')).toBeTruthy();
    expect(harness.requests.find((r) => r.path === '/api/flows/import')?.body).toEqual({
      file: exported,
    });
  });

  it('binds missing references before importing', async () => {
    const missingId = '01JZZZZZZZZZZZZZZZZZZZZZZZ';
    const harness = await renderList({
      'POST /api/flows/import': ({ body }) =>
        (body as { bindings?: unknown }).bindings === undefined
          ? {
              missing: [
                { kind: 'variable', key: `variable:${missingId}`, label: 'wins', where: ['rep1'] },
              ],
            }
          : { created: { flows: ['x'], variables: [] } },
    });
    await fromMore('Import...');
    const dialog = await screen.findByRole('dialog', { name: 'Import flows' });
    await userEvent.upload(
      within(dialog).getByLabelText('Flow file'),
      fileOf(JSON.stringify(exported)),
    );
    const select = await within(dialog).findByRole('combobox', { name: 'Replace wins' });
    expect(within(dialog).getByText(/used in Reply in chat/)).toBeTruthy();
    const importButton = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Import' });
    expect(importButton.disabled).toBe(true);
    await userEvent.selectOptions(select, RAIDS_ID);
    await userEvent.click(importButton);
    await waitFor(() => {
      expect(harness.requests.filter((r) => r.path === '/api/flows/import').at(-1)?.body).toEqual({
        file: exported,
        bindings: { [`variable:${missingId}`]: RAIDS_ID },
      });
    });
  });

  it("rejects a file that isn't JSON", async () => {
    const harness = await renderList();
    await fromMore('Import...');
    const dialog = await screen.findByRole('dialog', { name: 'Import flows' });
    await userEvent.upload(within(dialog).getByLabelText('Flow file'), fileOf('{nope'));
    expect(await within(dialog).findByText("This file isn't valid JSON.")).toBeTruthy();
    expect(harness.requests.some((r) => r.path === '/api/flows/import')).toBe(false);
  });
});
