// @vitest-environment happy-dom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import { Look } from '../src/contract.ts';
import panel from '../src/panel.tsx';

const page = panel.pages.find((candidate) => candidate.path === 'styles');
const StylesPage = page?.component ?? (() => null);

const style = (id: string, name: string, usedBy: readonly { id: string; name: string }[] = []) => ({
  id,
  name,
  looks: [Look.parse({ name: 'Normal' })],
  defaultLook: 'Normal',
  usedBy,
});
const STYLES = [style('s1', 'Hydrate', [{ id: 'o1', name: 'Hydrate box' }]), style('s2', 'Plain')];

async function open(styles: readonly unknown[] = STYLES) {
  const ui = renderPluginUi(<StylesPage />);
  await waitFor(() => {
    expect(ui.server.calls('variables.styles')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('variables.styles', styles);
  });
  return ui;
}

const row = async (name: string) => screen.findByRole('region', { name });

describe('Overlay styles page', () => {
  it('registers the page for owners', () => {
    expect(page).toMatchObject({ path: 'styles', title: 'Overlay styles' });
    expect(page?.minRole ?? 'owner').toBe('owner');
  });

  it('lists saved styles with their overlays', async () => {
    await open();
    expect(within(await row('Hydrate')).getByText('Used by: Hydrate box')).toBeTruthy();
    expect(within(await row('Plain')).getByText('Not used')).toBeTruthy();
  });

  it('renames a style', async () => {
    const { server } = await open();
    await userEvent.click(within(await row('Plain')).getByRole('button', { name: 'Rename' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename style' });
    const name = within(dialog).getByLabelText<HTMLInputElement>('Name');
    expect(name.value).toBe('Plain');
    await userEvent.clear(name);
    await userEvent.type(name, 'Hydrate');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
    await waitFor(() => {
      expect(server.calls('variables.renameStyle')).toHaveLength(1);
    });
    expect(server.calls('variables.renameStyle')[0]).toMatchObject({
      input: { id: 's2', name: 'Hydrate' },
    });
    act(() => {
      server.answer('variables.renameStyle', {
        ok: false,
        reason: 'custom',
        error: { code: 'style-name-taken', name: 'Hydrate' },
      });
    });
    expect(await within(dialog).findByText('A style with this name exists.')).toBeTruthy();
    await userEvent.clear(name);
    await userEvent.type(name, 'Quiet');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
    await waitFor(() => {
      expect(server.calls('variables.renameStyle')).toHaveLength(2);
    });
    act(() => {
      server.answer('variables.renameStyle', { ok: true });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Rename style' })).toBeNull();
    });
  });

  it('says when renaming fails', async () => {
    const { server } = await open();
    await userEvent.click(within(await row('Plain')).getByRole('button', { name: 'Rename' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename style' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
    await waitFor(() => {
      expect(server.calls('variables.renameStyle')).toHaveLength(1);
    });
    act(() => {
      server.fail('variables.renameStyle', 'timeout', 'No answer');
    });
    expect(await within(dialog).findByText('Could not rename the style: No answer')).toBeTruthy();
  });

  it('deletes an unused style after confirmation', async () => {
    const { server } = await open();
    await userEvent.click(within(await row('Plain')).getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete Plain?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(server.calls('variables.deleteStyle')).toHaveLength(1);
    });
    expect(server.calls('variables.deleteStyle')[0]).toMatchObject({ input: { id: 's2' } });
  });

  it("doesn't offer deleting a style in use", async () => {
    await open();
    const hydrate = await row('Hydrate');
    expect(within(hydrate).getByRole('button', { name: 'Delete' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(
      within(hydrate).getByText('Pick another style in these overlays to delete it.'),
    ).toBeTruthy();
  });

  it('says when there are no saved styles', async () => {
    await open([]);
    expect(await screen.findByText('No saved styles')).toBeTruthy();
    expect(
      screen.getByText("Save one from an overlay's Advanced settings in Admin > Overlays."),
    ).toBeTruthy();
  });
});
