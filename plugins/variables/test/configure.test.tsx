// @vitest-environment happy-dom
import { act, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import type { RuntimeOverlayConfigureProps } from '@petalbot/ui-sdk';
import { DisplayConfig, Look } from '../src/contract.ts';
import panel from '../src/panel.tsx';
import { COUNTER_CSS } from '../src/presets.ts';

const Configure: ComponentType<RuntimeOverlayConfigureProps> =
  panel.overlays?.find((overlay) => overlay.name === 'display')?.configure ?? (() => null);

const variables = [
  { id: 'H', name: 'hydrate', type: 'number', scope: 'global', modsMayUse: true },
  { id: 'G', name: 'goal', type: 'number', scope: 'global', modsMayUse: true },
  { id: 'P', name: 'hugs', type: 'number', scope: 'viewer', modsMayUse: true },
];

const hydrateStyle = (
  usedBy = [
    { id: 'o1', name: 'Me' },
    { id: 'o2', name: 'Deaths' },
  ],
) => ({
  id: 's1',
  name: 'Hydrate',
  looks: [Look.parse({ name: 'Normal' })],
  defaultLook: 'Normal',
  usedBy,
});

async function open(
  overrides: Record<string, unknown> = {},
  styles: readonly unknown[] = [hydrateStyle()],
) {
  const save = vi.fn<(config: unknown) => Promise<void>>(() => Promise.resolve());
  const config = DisplayConfig.parse({ variable: 'H', ...overrides });
  const ui = renderPluginUi(<Configure config={config} save={save} instanceId="o1" />);
  await waitFor(() => {
    expect(ui.server.calls('core.variables')).toHaveLength(1);
    expect(ui.server.calls('variables.styles')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('core.variables', variables);
    ui.server.answer('variables.styles', styles);
  });
  await screen.findByLabelText('Variable');
  return { save, server: ui.server };
}

/** A custom style with the given looks. */
const custom = (looks: readonly Record<string, unknown>[] = [{ name: 'Normal' }]) => ({
  style: 'custom',
  looks,
  defaultLook: looks[0]?.name,
});

const saved = (save: ReturnType<typeof vi.fn>) =>
  save.mock.calls.at(-1)?.[0] as Record<string, unknown>;

const clickSave = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
};

const fill = async (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  await userEvent.clear(field);
  if (value === '') return;
  await userEvent.click(field);
  await userEvent.paste(value);
};

describe('display configure form', () => {
  it('saves the simple fields', async () => {
    const { save } = await open();
    const variable = screen.getByLabelText<HTMLSelectElement>('Variable');
    expect([...variable.options].map((option) => option.text)).toEqual(['hydrate', 'goal']);
    await userEvent.selectOptions(variable, 'G');
    expect(screen.getByLabelText<HTMLInputElement>('Label').placeholder).toBe('goal');
    await fill('Label', 'Goals');
    await userEvent.selectOptions(screen.getByLabelText('Size'), 'large');
    await userEvent.click(screen.getByLabelText('Starts shown'));
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({
      variable: 'G',
      label: 'Goals',
      size: 'large',
      startsShown: true,
      style: 'preset:counter',
      template: '',
    });
  });

  it('lists presets, saved styles and custom', async () => {
    await open();
    const style = screen.getByLabelText<HTMLSelectElement>('Style');
    expect([...style.options].map((option) => [option.value, option.text])).toEqual([
      ['preset:counter', 'Counter'],
      ['style:s1', 'Hydrate'],
      ['custom', 'Custom (this overlay only)'],
    ]);
  });

  it('hides the advanced options until opened', async () => {
    await open();
    expect(screen.getByText('Advanced').closest('details')?.open).toBe(false);
  });

  it('edits the template with names', async () => {
    const { save } = await open({ template: '{vars.#H} hydrates' });
    const template = screen.getByLabelText<HTMLInputElement>('Template');
    expect(template.value).toBe('{vars.hydrate} hydrates');
    await fill('Template', '{vars.nope} left');
    await clickSave();
    expect(await screen.findByText('No variable "nope"')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    await fill('Template', '{vars.goal} left');
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({ template: '{vars.#G} left' });
    await fill('Template', '');
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(saved(save)).toMatchObject({ template: '' });
  });

  it('shows a preset read-only and copies it', async () => {
    const { save } = await open();
    expect(screen.getByLabelText('Look name')).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: '+ Add look' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Make a copy to edit' }));
    expect(screen.getByLabelText<HTMLSelectElement>('Style').value).toBe('custom');
    expect(screen.getByLabelText('Look name')).toHaveProperty('disabled', false);
    expect(screen.getByLabelText<HTMLTextAreaElement>('CSS').value).toContain('pb-bump');
    expect(screen.getByLabelText<HTMLInputElement>('Size (px)').placeholder).toBe('From Size');
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({
      style: 'custom',
      looks: [{ name: 'Normal', size: null, color: '', css: COUNTER_CSS }],
      defaultLook: 'Normal',
    });
  });

  it('edits a saved style everywhere', async () => {
    const { save, server } = await open();
    await userEvent.selectOptions(screen.getByLabelText('Style'), 'style:s1');
    expect(screen.getByText('Also used by: Deaths')).toBeTruthy();
    await fill('Font', 'Comic');
    await clickSave();
    await waitFor(() => {
      expect(server.calls('variables.updateStyle')).toHaveLength(1);
    });
    expect(server.calls('variables.updateStyle')[0]).toMatchObject({
      input: { id: 's1', looks: [{ name: 'Normal', font: 'Comic' }], defaultLook: 'Normal' },
    });
    expect(save).not.toHaveBeenCalled();
    act(() => {
      server.answer('variables.updateStyle', { ok: true });
    });
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({ style: 'style:s1' });
  });

  it("doesn't save the overlay when the style can't be saved", async () => {
    const { save, server } = await open({ style: 'style:s1' });
    await clickSave();
    await waitFor(() => {
      expect(server.calls('variables.updateStyle')).toHaveLength(1);
    });
    act(() => {
      server.answer('variables.updateStyle', {
        ok: false,
        reason: 'not-found',
        error: { code: 'style-not-found', style: 's1' },
      });
    });
    expect(await screen.findByText('This style no longer exists.')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it('says when a saved style is used only here', async () => {
    await open({ style: 'style:s1' }, [hydrateStyle([{ id: 'o1', name: 'Me' }])]);
    expect(screen.getByText('Used by: only this overlay')).toBeTruthy();
  });

  it('keeps the stored custom looks when a saved style is selected', async () => {
    const { save, server } = await open(custom([{ name: 'Mine', color: 'red' }]));
    await userEvent.selectOptions(screen.getByLabelText('Style'), 'style:s1');
    await clickSave();
    await waitFor(() => {
      expect(server.calls('variables.updateStyle')).toHaveLength(1);
    });
    act(() => {
      server.answer('variables.updateStyle', { ok: true });
    });
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({
      style: 'style:s1',
      looks: [{ name: 'Mine', color: 'red' }],
      defaultLook: 'Mine',
    });
    await userEvent.selectOptions(screen.getByLabelText('Style'), 'custom');
    expect(screen.getByLabelText<HTMLInputElement>('Look name').value).toBe('Mine');
  });

  it('saves a custom style as a shared style', async () => {
    const { save, server } = await open(custom([{ name: 'Mine' }]));
    await userEvent.click(screen.getByRole('button', { name: 'Save as shared style' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as shared style' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Hydrate');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('variables.createStyle')).toHaveLength(1);
    });
    expect(server.calls('variables.createStyle')[0]).toMatchObject({
      input: { name: 'Hydrate', looks: [{ name: 'Mine' }], defaultLook: 'Mine' },
    });
    act(() => {
      server.answer('variables.createStyle', {
        ok: false,
        reason: 'custom',
        error: { code: 'style-name-taken', name: 'Hydrate' },
      });
    });
    expect(await within(dialog).findByText('A style with this name exists.')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('variables.createStyle')).toHaveLength(2);
    });
    act(() => {
      server.answer('variables.createStyle', { ok: true, id: 's9' });
    });
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({ style: 'style:s9', looks: [{ name: 'Mine' }] });
  });

  it('checks the form before saving a shared style', async () => {
    const { save, server } = await open(custom([{ name: 'Mine' }]));
    await fill('Look name', '');
    await userEvent.click(screen.getByRole('button', { name: 'Save as shared style' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as shared style' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Hydrate');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Fix the errors in the form first.')).toBeTruthy();
    expect(screen.getByText('Give each look a name')).toBeTruthy();
    expect(server.calls('variables.createStyle')).toHaveLength(0);
    expect(save).not.toHaveBeenCalled();
  });

  it('says when saving a shared style fails', async () => {
    const { save, server } = await open(custom([{ name: 'Mine' }]));
    await userEvent.click(screen.getByRole('button', { name: 'Save as shared style' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as shared style' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Hydrate');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('variables.createStyle')).toHaveLength(1);
    });
    act(() => {
      server.fail('variables.createStyle', 'validation', 'Invalid input');
    });
    expect(await within(dialog).findByText('Could not save the style: Invalid input')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it('keeps the default look when it is renamed', async () => {
    const { save } = await open({
      ...custom([{ name: 'Big' }, { name: 'Normal' }]),
      defaultLook: 'Normal',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Normal' }));
    await fill('Look name', 'Calm');
    expect(screen.getByLabelText<HTMLSelectElement>('Default look').value).toBe('Calm');
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({ defaultLook: 'Calm' });
  });

  it('adds, renames and removes looks', async () => {
    const { save } = await open(custom());
    expect(screen.getByRole('button', { name: 'Remove look' })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: '+ Add look' }));
    const second = screen.getByRole('button', { name: 'Look 2' });
    expect(second.getAttribute('aria-pressed')).toBe('true');
    await fill('Look name', 'Normal');
    await clickSave();
    expect(await screen.findByText('Each look needs its own name')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    await fill('Look name', 'Celebrate');
    await userEvent.selectOptions(screen.getByLabelText('Default look'), 'Celebrate');
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({
      looks: [{ name: 'Normal' }, { name: 'Celebrate' }],
      defaultLook: 'Celebrate',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Remove look' }));
    expect(screen.queryByRole('button', { name: 'Celebrate' })).toBeNull();
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(saved(save)).toMatchObject({ looks: [{ name: 'Normal' }], defaultLook: 'Normal' });
  });

  it("edits a look's fields and CSS", async () => {
    const { save } = await open(custom());
    for (const label of ['Font', 'Color', 'Backdrop']) {
      expect(screen.getByLabelText<HTMLInputElement>(label).placeholder).toBe('Theme');
    }
    expect(screen.getByLabelText<HTMLInputElement>('Corner radius (px)').placeholder).toBe('Theme');
    await fill('Font', 'Nunito');
    await fill('Size (px)', '30');
    await fill('Color', '#ff0000');
    await fill('Backdrop', '#000000');
    await fill('Corner radius (px)', '4');
    await fill('Backdrop image URL', 'https://example.com/bg.png');
    await fill('CSS', '.pb-value { color: gold; }');
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({
      style: 'custom',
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

  it('clears a number field back to From Size', async () => {
    const { save } = await open(custom([{ name: 'Normal', size: 30 }]));
    await fill('Size (px)', '');
    await clickSave();
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(saved(save)).toMatchObject({ looks: [{ name: 'Normal', size: null }] });
  });

  it("shows the remaining look's numbers after removing the selected one", async () => {
    await open(
      custom([
        { name: 'Big', size: 90 },
        { name: 'Small', size: 20 },
      ]),
    );
    expect(screen.getByLabelText<HTMLInputElement>('Size (px)').value).toBe('90');
    await userEvent.click(screen.getByRole('button', { name: 'Remove look' }));
    expect(screen.getByLabelText<HTMLInputElement>('Look name').value).toBe('Small');
    expect(screen.getByLabelText<HTMLInputElement>('Size (px)').value).toBe('20');
  });
});
