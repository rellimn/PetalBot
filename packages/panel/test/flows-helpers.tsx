/** Helpers for the flow page tests: render a flow read-only or in edit mode, reach its parts. */
import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { Block, Flow } from '@petalbot/flows';
import type { PanelUser } from '@petalbot/sdk';
import type { VariableRow } from '../src/flows/api.ts';
import { readDraft } from '../src/flows/draft.ts';
import { FLOW_ID, catalog, flowRoutes, server } from './flows-fixtures.ts';
import { renderApp, type Handler } from './harness.tsx';

/** No plugin offers a retryable step yet: this catalog pretends chat.send is one. */
export const retryable = {
  ...catalog,
  steps: catalog.steps.map((s) => (s.id === 'chat.send' ? { ...s, retryable: true } : s)),
};

export interface FlowOptions {
  readonly variables?: VariableRow[];
  readonly routes?: Record<string, Handler>;
  readonly user?: PanelUser;
  readonly permissions?: Record<string, boolean>;
  readonly others?: readonly Flow[];
}

/** The flow page of `stored`, read-only. */
export async function viewFlow(stored: Flow, options: FlowOptions = {}) {
  const harness = await renderApp({
    path: `/flows/${stored.id}`,
    ...(options.user ? { user: options.user } : {}),
    ...(options.permissions ? { permissions: options.permissions } : {}),
    routes: {
      ...flowRoutes(
        server({ flows: [stored, ...(options.others ?? [])], variables: options.variables ?? [] }),
      ),
      'GET /api/flows/catalog': () => retryable,
      ...options.routes,
    },
  });
  await screen.findByRole('heading', { level: 1 });
  return harness;
}

/** The flow page of `stored` in edit mode. */
export async function editFlow(stored: Flow, options: FlowOptions = {}) {
  const harness = await viewFlow(stored, options);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await screen.findByRole('textbox', { name: 'Flow name' });
  return harness;
}

export const canvas = () => screen.getByRole('group', { name: 'Flow' });
export const draftBlocks = (id = FLOW_ID): readonly Block[] => readDraft(id)?.flow.blocks ?? [];
export const draftFlow = (id = FLOW_ID): Flow | undefined => readDraft(id)?.flow;

/** A closed line by its label ("Text" finds the button "Text: ..."). */
export const line = (label: string) =>
  within(canvas()).getByRole('button', { name: new RegExp(`^${label}:`) });

/** Clicks a block's name (selects it). */
export async function selectBlock(name: string) {
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
}

/** Opens the selected block's "..." menu. */
export async function openMenu(name: string) {
  await userEvent.click(screen.getByRole('button', { name: `More actions for ${name}` }));
}

export async function addFrom(lane: string, label: string) {
  await userEvent.click(within(canvas()).getByRole('button', { name: `Add step to ${lane}` }));
  const menu = await screen.findByRole('dialog', { name: 'Add step' });
  await userEvent.click(within(menu).getByRole('option', { name: label }));
}
