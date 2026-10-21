// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import type { RuntimeOverlayConfigureProps } from '@petalbot/ui-sdk';
import { DisplayConfig } from '../src/contract.ts';
import panel from '../src/panel.tsx';

const Configure: ComponentType<RuntimeOverlayConfigureProps> =
  panel.overlays?.find((overlay) => overlay.name === 'display')?.configure ?? (() => null);

const variables = [
  { id: 'H', name: 'hydrate', type: 'number', scope: 'global', modsMayUse: true },
  { id: 'G', name: 'goal', type: 'number', scope: 'global', modsMayUse: true },
];

async function open(overrides: Record<string, unknown> = {}) {
  const save = vi.fn<(config: unknown) => Promise<void>>(() => Promise.resolve());
  const config = DisplayConfig.parse({ template: '{vars.#H} hydrates', ...overrides });
  const ui = renderPluginUi(<Configure config={config} save={save} instanceId="o1" />);
  await waitFor(() => {
    expect(ui.server.calls('core.variables')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('core.variables', variables);
  });
  await screen.findByLabelText('Shows');
  return { save };
}

const saved = (save: ReturnType<typeof vi.fn>) =>
  save.mock.calls.at(-1)?.[0] as Record<string, unknown>;

describe('display configure form', () => {
  it('edits the template with names', async () => {
    const { save } = await open();
    const template = screen.getByLabelText<HTMLInputElement>('Shows');
    expect(template.value).toBe('{vars.hydrate} hydrates');
    await userEvent.clear(template);
    await userEvent.click(template);
    await userEvent.paste('{vars.nope} left');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('No variable "nope"')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    await userEvent.clear(template);
    await userEvent.paste('{vars.goal} left');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({ template: '{vars.#G} left', startsShown: false });
  });

  it('adds, renames and removes looks', async () => {
    const { save } = await open();
    expect(screen.getByRole('button', { name: 'Remove look' })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: '+ Add look' }));
    const second = screen.getByRole('button', { name: 'Look 2' });
    expect(second.getAttribute('aria-pressed')).toBe('true');
    const name = screen.getByLabelText<HTMLInputElement>('Look name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Normal');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Each look needs its own name')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    await userEvent.clear(name);
    await userEvent.type(name, 'Celebrate');
    await userEvent.selectOptions(screen.getByLabelText('Default look'), 'Celebrate');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({
      looks: [{ name: 'Normal' }, { name: 'Celebrate' }],
      defaultLook: 'Celebrate',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Remove look' }));
    expect(screen.queryByRole('button', { name: 'Celebrate' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(saved(save)).toMatchObject({ looks: [{ name: 'Normal' }], defaultLook: 'Normal' });
  });

  it("edits a look's fields and CSS", async () => {
    const { save } = await open();
    const fill = async (label: string, value: string) => {
      const field = screen.getByLabelText(label);
      await userEvent.clear(field);
      await userEvent.click(field);
      await userEvent.paste(value);
    };
    await fill('Font', 'Nunito');
    await fill('Size (px)', '30');
    await fill('Color', '#ff0000');
    await fill('Backdrop', '#000000');
    await fill('Corner radius (px)', '4');
    await fill('Backdrop image URL', 'https://example.com/bg.png');
    await fill('CSS', '.pb-value { color: gold; }');
    await userEvent.click(screen.getByLabelText('Starts shown'));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toEqual({
      template: '{vars.#H} hydrates',
      startsShown: true,
      looks: [
        {
          name: 'Normal',
          font: 'Nunito',
          size: 30,
          color: '#ff0000',
          backdrop: '#000000',
          radius: 4,
          image: 'https://example.com/bg.png',
          css: '.pb-value { color: gold; }',
        },
      ],
      defaultLook: 'Normal',
    });
  });

  it("shows the remaining look's numbers after removing the selected one", async () => {
    await open({
      looks: [
        { name: 'Big', size: 90 },
        { name: 'Small', size: 20 },
      ],
    });
    expect(screen.getByLabelText<HTMLInputElement>('Size (px)').value).toBe('90');
    await userEvent.click(screen.getByRole('button', { name: 'Remove look' }));
    expect(screen.getByLabelText<HTMLInputElement>('Look name').value).toBe('Small');
    expect(screen.getByLabelText<HTMLInputElement>('Size (px)').value).toBe('20');
  });
});
