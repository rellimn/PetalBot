// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import type { RuntimeOverlayConfigureProps } from '@petalbot/ui-sdk';
import { BUILTINS } from '../src/builtins.ts';
import { DisplayConfig } from '../src/contract.ts';
import panel from '../src/panel.tsx';
import { subGoal } from './component/fixtures.ts';

const Configure: ComponentType<RuntimeOverlayConfigureProps> =
  panel.overlays?.find((overlay) => overlay.name === 'display')?.configure ?? (() => null);

const variables = [
  { id: 'v1', name: 'subsToday', type: 'number', scope: 'global', modsMayUse: true },
  { id: 'v2', name: 'subGoal', type: 'number', scope: 'global', modsMayUse: true },
  { id: 'v3', name: 'hugs', type: 'number', scope: 'viewer', modsMayUse: true },
];

const components = (goal = subGoal) => [
  ...BUILTINS.map((builtin) => ({
    ...builtin.component,
    ref: builtin.ref,
    builtin: true,
    usedBy: [],
  })),
  { ...goal, name: 'Sub goal', ref: 'component:sg', builtin: false, usedBy: [] },
];

async function open(overrides: Record<string, unknown> = {}, list = components()) {
  const save = vi.fn<(config: unknown) => Promise<void>>(() => Promise.resolve());
  const config = DisplayConfig.parse({ variable: 'v1', ...overrides });
  const ui = renderPluginUi(<Configure config={config} save={save} instanceId="o1" />);
  await waitFor(() => {
    expect(ui.server.calls('core.variables')).toHaveLength(1);
    expect(ui.server.calls('variables.components')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('core.variables', variables);
    ui.server.answer('variables.components', list);
  });
  await screen.findByLabelText('Variable');
  return { save };
}

const saved = (save: ReturnType<typeof vi.fn>) =>
  save.mock.calls.at(-1)?.[0] as Record<string, unknown>;

const optionsOf = (label: string) =>
  [...screen.getByLabelText<HTMLSelectElement>(label).options].map((option) => option.text);

describe('display configure form', () => {
  it('saves component, bindings and starts shown', async () => {
    const { save } = await open();
    expect(optionsOf('Component')).toEqual(['Counter', 'Sub goal']);
    await userEvent.selectOptions(screen.getByLabelText('Component'), 'component:sg');
    await userEvent.selectOptions(screen.getByLabelText('goal'), 'variable');
    await userEvent.selectOptions(screen.getByLabelText('goal: variable'), 'v2');
    await userEvent.selectOptions(screen.getByLabelText('hint'), 'fixed');
    await userEvent.click(screen.getByLabelText('hint: text'));
    await userEvent.paste('Daily subs (eating a chili)');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(saved(save)).toEqual({
      variable: 'v1',
      component: 'component:sg',
      bindings: {
        g: { kind: 'variable', variable: 'v2' },
        h: { kind: 'fixed', value: 'Daily subs (eating a chili)' },
      },
      startsShown: false,
    });
  });

  it('offers Variable name only for text slots', async () => {
    await open({ component: 'component:sg' });
    expect(optionsOf('hint')).toEqual(["Overlay's variable", 'Variable', 'Variable name', 'Fixed']);
    expect(optionsOf('goal')).toEqual(["Overlay's variable", 'Variable', 'Fixed']);
    expect(optionsOf('Variable')).toEqual(['subsToday', 'subGoal']);
  });

  it('keeps bindings across a slot rename', async () => {
    const renamed = {
      ...subGoal,
      slots: subGoal.slots.map((slot) => (slot.id === 'g' ? { ...slot, name: 'target' } : slot)),
    };
    const { save } = await open(
      { component: 'component:sg', bindings: { g: { kind: 'variable', variable: 'v2' } } },
      components(renamed),
    );
    expect(screen.getByLabelText<HTMLSelectElement>('target').value).toBe('variable');
    expect(screen.getByLabelText<HTMLSelectElement>('target: variable').value).toBe('v2');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(saved(save).bindings).toEqual({ g: { kind: 'variable', variable: 'v2' } });
  });

  it('a component that no longer exists says so', async () => {
    await open({ component: 'component:gone' });
    expect(optionsOf('Component')).toContain('Unknown component');
    expect(screen.getByText('This component no longer exists. Pick another one.')).toBeTruthy();
  });
});
