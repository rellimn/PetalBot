// @vitest-environment happy-dom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { PanelUser } from '@petalbot/sdk';
import { renderPluginUi } from '@petalbot/testing/ui';
import panel from '../src/panel.tsx';

const widget = (id: string) =>
  panel.widgets.find((candidate) => candidate.id === id)?.component ?? (() => null);
const ValueWidget = widget('value');
const RunFlowWidget = widget('run-flow');

const mod: PanelUser = { id: 'm', name: 'Mia', role: 'mod' };
const number = { id: 'H', name: 'hydrate', type: 'number', scope: 'global', modsMayUse: true };
const text = { id: 'T', name: 'title', type: 'text', scope: 'global', modsMayUse: true };

async function value(
  config: Record<string, unknown>,
  options: {
    variable?: Record<string, unknown>;
    current?: number | string;
    modsMayEdit?: boolean;
    user?: PanelUser;
  } = {},
) {
  const variable = options.variable ?? number;
  const ui = renderPluginUi(<ValueWidget config={config} instanceId="w1" />, {
    ...(options.user ? { user: options.user } : {}),
  });
  const asMod = options.user?.role === 'mod';
  await waitFor(() => {
    expect(ui.server.calls('core.variables')).toHaveLength(1);
    expect(ui.server.calls('core.variableValues')).toHaveLength(1);
    expect(ui.server.calls('core.permissions')).toHaveLength(asMod ? 1 : 0);
  });
  act(() => {
    ui.server.answer('core.variables', [variable]);
    ui.server.answer('core.variableValues', {
      [variable.id as string]: { name: variable.name, value: options.current ?? 99 },
    });
    if (asMod) {
      ui.server.answer('core.permissions', {
        mods: {
          'core.editVariables': options.modsMayEdit ?? false,
          // Edit flows doesn't cover variables.
          'core.editFlows': true,
        },
      });
    }
  });
  await screen.findByText(String(options.current ?? 99));
  return ui;
}

const base = { variable: 'H', plus: true, minus: false, set: false, reset: false, amount: 1 };

describe('Variable widget', () => {
  it('shows the value and the ticked buttons', async () => {
    const { server } = await value({ ...base, minus: true, amount: 5 });
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '+5' }));
    expect(server.calls('core.addToVariable').at(-1)).toMatchObject({
      input: { variable: 'H', amount: 5 },
    });
    await userEvent.click(screen.getByRole('button', { name: '-5' }));
    expect(server.calls('core.addToVariable').at(-1)).toMatchObject({
      input: { variable: 'H', amount: -5 },
    });
    act(() => {
      server.emit('core.variableChanged', {
        variable: 'H',
        name: 'hydrate',
        value: 104,
        previous: 99,
      });
    });
    expect(await screen.findByText('104')).toBeTruthy();
  });

  it('offers only Set and Reset for a text variable', async () => {
    const { server } = await value(
      { ...base, variable: 'T', minus: true, set: true, reset: true },
      { variable: text, current: 'Hydrate!' },
    );
    expect(screen.queryByRole('button', { name: '+1' })).toBeNull();
    expect(screen.queryByRole('button', { name: '-1' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    const popover = await screen.findByRole('dialog', { name: 'Change title' });
    const input = within(popover).getByLabelText<HTMLInputElement>('Value');
    expect(input.value).toBe('Hydrate!');
    await userEvent.clear(input);
    await userEvent.type(input, 'Drink up');
    await userEvent.click(within(popover).getByRole('button', { name: 'Save' }));
    expect(server.calls('core.setVariable').at(-1)).toMatchObject({
      input: { variable: 'T', value: 'Drink up' },
    });
  });

  it('Set... opens the edit popover and Enter sets the value', async () => {
    const { server } = await value({ ...base, set: true });
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    const popover = await screen.findByRole('dialog', { name: 'Change hydrate' });
    const input = within(popover).getByLabelText<HTMLInputElement>('Value');
    await userEvent.clear(input);
    expect(within(popover).getByText('Enter a number')).toBeTruthy();
    expect(within(popover).getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    await userEvent.type(input, '-3{Enter}');
    await waitFor(() => {
      expect(server.calls('core.setVariable').at(-1)).toMatchObject({
        input: { variable: 'H', value: -3 },
      });
    });
    act(() => {
      server.answer('core.setVariable', { ok: true, value: -3 });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Change hydrate' })).toBeNull();
    });
  });

  it('a failed set stays open with the reason', async () => {
    const { server } = await value({ ...base, set: true });
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    const popover = await screen.findByRole('dialog', { name: 'Change hydrate' });
    await userEvent.type(within(popover).getByLabelText('Value'), '{Enter}');
    await waitFor(() => {
      expect(server.calls('core.setVariable')).toHaveLength(1);
    });
    act(() => {
      server.answer('core.setVariable', {
        ok: false,
        reason: 'forbidden',
        error: { code: 'not-allowed' },
      });
    });
    expect(await within(popover).findByText('This action is not allowed.')).toBeTruthy();
    expect(within(popover).getByText('Saving the value failed')).toBeTruthy();
  });

  it('a moved value shows Changed to X meanwhile in the widget popover', async () => {
    const { server } = await value({ ...base, set: true });
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    const popover = await screen.findByRole('dialog', { name: 'Change hydrate' });
    act(() => {
      server.emit('core.variableChanged', {
        variable: 'H',
        name: 'hydrate',
        value: 120,
        previous: 99,
      });
    });
    expect(await within(popover).findByText(/Changed to 120 meanwhile/)).toBeTruthy();
    await userEvent.click(within(popover).getByRole('button', { name: 'Use 120' }));
    expect(within(popover).getByLabelText<HTMLInputElement>('Value').value).toBe('120');
  });

  it('sets a yes/no variable', async () => {
    const flag = { id: 'Y', name: 'live', type: 'yesno', scope: 'global', modsMayUse: true };
    const { server } = await value(
      { ...base, variable: 'Y', set: true },
      { variable: flag, current: 'no' },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    const popover = await screen.findByRole('dialog', { name: 'Change live' });
    await userEvent.click(within(popover).getByRole('button', { name: 'yes' }));
    await userEvent.click(within(popover).getByRole('button', { name: 'Save' }));
    expect(server.calls('core.setVariable').at(-1)).toMatchObject({
      input: { variable: 'Y', value: true },
    });
  });

  it('a mod without rights gets a disabled Set... with the not-allowed title', async () => {
    await value({ ...base, set: true }, { user: mod, variable: { ...number, modsMayUse: false } });
    const set = screen.getByRole('button', { name: 'Set...' });
    expect(set).toHaveProperty('disabled', true);
    expect(set.getAttribute('title')).toBe("The owner hasn't allowed mods to change this");
  });

  it('disables buttons a mod may not use', async () => {
    await value(
      { ...base, reset: true },
      { user: mod, variable: { ...number, modsMayUse: false } },
    );
    const plus = screen.getByRole('button', { name: '+1' });
    expect(plus).toHaveProperty('disabled', true);
    expect(plus.getAttribute('title')).toBe("The owner hasn't allowed mods to change this");
    expect(screen.getByRole('button', { name: 'Reset' })).toHaveProperty('disabled', true);
  });

  it('lets a mod press with Edit variables', async () => {
    await value(base, { user: mod, variable: { ...number, modsMayUse: false }, modsMayEdit: true });
    expect(screen.getByRole('button', { name: '+1' })).toHaveProperty('disabled', false);
  });

  it('toggles the overlay', async () => {
    const { server } = await value({ ...base, overlay: 'o1' });
    await waitFor(() => {
      expect(server.calls('variables.overlayState')).toHaveLength(1);
    });
    act(() => {
      server.answer('variables.overlayState', { shown: false, mode: null });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Show overlay' }));
    expect(server.calls('variables.showOverlay').at(-1)).toMatchObject({
      input: { instance: 'o1' },
    });
    act(() => {
      server.answer('variables.showOverlay', { ok: true });
      server.emit('variables.overlayChanged', { instance: 'o1', shown: true, mode: null });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Hide overlay' }));
    expect(server.calls('variables.hideOverlay').at(-1)).toMatchObject({
      input: { instance: 'o1' },
    });
  });

  it('says when the variable is gone', async () => {
    const ui = renderPluginUi(<ValueWidget config={{ ...base, variable: 'X' }} instanceId="w1" />);
    await waitFor(() => {
      expect(ui.server.calls('core.variables')).toHaveLength(1);
    });
    act(() => {
      ui.server.answer('core.variables', [number]);
    });
    expect(await screen.findByText('This variable no longer exists')).toBeTruthy();
  });
});

describe('Run flow widget', () => {
  async function runFlow(config: Record<string, unknown>) {
    const ui = renderPluginUi(<RunFlowWidget config={config} instanceId="w2" />);
    await waitFor(() => {
      expect(ui.server.calls('core.manualFlows')).toHaveLength(1);
    });
    act(() => {
      ui.server.answer('core.manualFlows', [
        { id: 'F', name: 'Socials', enabled: true, modsMayUse: false },
      ]);
    });
    return ui;
  }

  it('runs a flow', async () => {
    const { server } = await runFlow({ flow: 'F', label: '', confirm: false });
    // "Run" on the button (the frame already shows the flow), the flow name for screen readers.
    const button = await screen.findByRole('button', { name: 'Run Socials' });
    expect(button.textContent).toBe('Run');
    await userEvent.click(button);
    expect(server.calls('core.runFlow').at(-1)).toMatchObject({ input: { flow: 'F' } });
    act(() => {
      server.answer('core.runFlow', {
        ok: false,
        reason: 'forbidden',
        error: { code: 'not-allowed' },
      });
    });
    expect(
      (await screen.findAllByText("The owner hasn't allowed mods to change this")).length,
    ).toBeGreaterThan(0);
  });

  it('asks before running when configured', async () => {
    const { server } = await runFlow({ flow: 'F', label: 'Post socials', confirm: true });
    await userEvent.click(await screen.findByRole('button', { name: 'Post socials' }));
    expect(server.calls('core.runFlow')).toHaveLength(0);
    // A second click right away counts as a double click and is ignored.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm run' }));
    expect(server.calls('core.runFlow')).toHaveLength(1);
  });
});
