// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import { BUILTINS } from '../src/builtins.ts';
import { ComponentsPage } from '../src/panel/ComponentsPage.tsx';
import { exportFile } from '../src/panel/exchange.ts';
import { subGoal } from './component/fixtures.ts';

const list = [
  ...BUILTINS.map((builtin) => ({
    ...builtin.component,
    ref: builtin.ref,
    builtin: true,
    usedBy: [],
  })),
  {
    ...subGoal,
    name: 'Sub goal',
    ref: 'component:sg',
    builtin: false,
    usedBy: [{ id: 'o1', name: 'Hydrate' }],
  },
];

async function open() {
  const ui = renderPluginUi(<ComponentsPage />);
  await waitFor(() => {
    expect(ui.server.calls('variables.components')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('variables.components', list);
  });
  await screen.findByText('Sub goal');
  return ui;
}

const row = (name: string) => {
  const cell = screen.getByRole('button', { name });
  const tr = cell.closest('tr');
  if (tr === null) throw new Error(`no row ${name}`);
  return within(tr);
};

const rowMenu = async (name: string) => {
  await userEvent.click(row(name).getByRole('button', { name: `${name} actions` }));
};

/** Answers the editor's preview queries (theme tokens and options). */
const answerPreview = async (server: Awaited<ReturnType<typeof open>>['server']) => {
  await waitFor(() => {
    expect(server.calls('core.themeTokens').length).toBeGreaterThan(0);
  });
  act(() => {
    server.answer('core.themeTokens', {});
    server.answer('core.themeOptions', [{ value: 'petal', label: 'Petal' }]);
  });
};

const newDraft = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'New component' }));
  const dialog = await screen.findByRole('dialog', { name: 'New component' });
  await userEvent.type(within(dialog).getByLabelText('Name'), `${name}{Enter}`);
  return screen.findByRole('heading', { name });
};

describe('components page', () => {
  it('lists built-ins first in a table and guards components in use', async () => {
    await open();
    const table = screen.getByRole('region', { name: 'Components' });
    const names = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((tr) => tr.querySelector('td')?.textContent);
    expect(names[0]).toContain('Counter');
    expect(row('Counter').getByText('Built-in')).toBeTruthy();
    expect(row('Sub goal').getByRole('link', { name: 'Hydrate' })).toBeTruthy();
    expect(row('Counter').getByText('-')).toBeTruthy();
  });

  it('leaves Used by links to the panel and does not open the component', async () => {
    await open();
    let reached = false;
    const onClick = (event: MouseEvent): void => {
      reached = true;
      // The panel would navigate; keep jsdom from trying.
      event.preventDefault();
    };
    document.addEventListener('click', onClick);
    try {
      await userEvent.click(row('Sub goal').getByRole('link', { name: 'Hydrate' }));
    } finally {
      document.removeEventListener('click', onClick);
    }
    expect(reached).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Sub goal' })).toBeNull();
  });

  it('Delete is disabled with Used by Hydrate', async () => {
    await open();
    await rowMenu('Sub goal');
    const item = await screen.findByRole('menuitem', { name: 'Delete...' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.textContent).toContain('Used by Hydrate');
  });

  it('components failure shows LoadFailed with retry', async () => {
    const ui = renderPluginUi(<ComponentsPage />);
    await waitFor(() => {
      expect(ui.server.calls('variables.components')).toHaveLength(1);
    });
    act(() => {
      ui.server.fail('variables.components', 'internal', 'boom');
    });
    expect(await screen.findByText("Couldn't load components.")).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(ui.server.calls('variables.components')).toHaveLength(2);
    });
    act(() => {
      ui.server.answer('variables.components', list);
    });
    expect(await screen.findByText('Sub goal')).toBeTruthy();
  });

  it('New component asks for a name and stores nothing until Save', async () => {
    const { server } = await open();
    await newDraft('Glow');
    await answerPreview(server);
    expect(server.calls('variables.createComponent')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('variables.createComponent')).toHaveLength(1);
    });
    expect(server.calls('variables.createComponent')[0]?.input).toMatchObject({ name: 'Glow' });
  });

  it('the New component dialog checks the name against the list', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'New component' }));
    const dialog = await screen.findByRole('dialog', { name: 'New component' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'sub goal{Enter}');
    expect(within(dialog).getByText('A component with this name exists.')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'New component' })).toBeTruthy();
  });

  it('Back from an untouched new draft asks and then stores nothing', async () => {
    const { server } = await open();
    await newDraft('Glow');
    await answerPreview(server);
    await userEvent.click(screen.getByRole('button', { name: 'Components' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save your changes?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('region', { name: 'Components' })).toBeTruthy();
    expect(server.calls('variables.createComponent')).toHaveLength(0);
  });

  it('Save on a draft creates it and the editor continues', async () => {
    const { server } = await open();
    await newDraft('Glow');
    await answerPreview(server);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('variables.createComponent')).toHaveLength(1);
    });
    act(() => {
      server.answer('variables.createComponent', { ok: true, ref: 'component:new' });
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    });
    expect(screen.getByRole('heading', { name: 'Glow' })).toBeTruthy();
    const markup = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Markup' });
    await userEvent.type(markup, ' ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('variables.updateComponent')).toHaveLength(1);
    });
    expect(server.calls('variables.updateComponent')[0]?.input).toMatchObject({
      ref: 'component:new',
    });
  });

  it('a name taken at Save keeps the draft and says so', async () => {
    const { server } = await open();
    await newDraft('Glow');
    await answerPreview(server);
    await userEvent.type(screen.getByRole('textbox', { name: 'Markup' }), ' ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(server.calls('variables.createComponent')).toHaveLength(1);
    });
    act(() => {
      server.answer('variables.createComponent', {
        ok: false,
        reason: 'custom',
        error: { code: 'component-name-taken', name: 'Glow' },
      });
    });
    expect(await screen.findByText('A component with this name exists.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Glow' })).toBeTruthy();
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Markup' }).value.endsWith(' '),
    ).toBe(true);
  });

  it('Duplicate opens an unsaved Counter copy draft', async () => {
    const { server } = await open();
    await rowMenu('Counter');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Make a copy to edit' }));
    expect(await screen.findByRole('heading', { name: 'Counter copy' })).toBeTruthy();
    await answerPreview(server);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Markup' }).value).toBe(
      BUILTINS[0]?.component.markup,
    );
    expect(server.calls('variables.createComponent')).toHaveLength(0);
  });

  it('a built-in opens read-only with Make a copy to edit', async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Counter' }));
    expect(await screen.findByRole('heading', { name: 'Counter' })).toBeTruthy();
    await answerPreview(server);
    expect(
      screen.getByText("Built-in components can't be changed. Make a copy to edit it."),
    ).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Markup' }).disabled).toBe(
      true,
    );
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Make a copy to edit' }));
    expect(await screen.findByRole('heading', { name: 'Counter copy' })).toBeTruthy();
  });

  it('imports a valid file and refuses one that is not a component', async () => {
    const { server } = await open();
    const input = screen.getByLabelText('Import a component file');
    const bad = new File(['{"x":1}'], 'x.json', { type: 'application/json' });
    await userEvent.upload(input, bad);
    expect(await screen.findByText('This file is not a PetalBot component.')).toBeTruthy();
    expect(server.calls('variables.importComponent')).toHaveLength(0);
    const good = exportFile({ ...subGoal, name: 'Shared goal' });
    await userEvent.upload(input, new File([good.text], good.name, { type: 'application/json' }));
    await waitFor(() => {
      expect(server.calls('variables.importComponent')).toHaveLength(1);
    });
    expect(server.calls('variables.importComponent')[0]?.input).toMatchObject({
      name: 'Shared goal',
    });
  });

  it('import reports removed parts', async () => {
    const { server } = await open();
    const input = screen.getByLabelText('Import a component file');
    const risky = exportFile({
      ...subGoal,
      name: 'Risky',
      markup: '<b onclick="alert(1)">{current}</b><script>x()</script>',
    });
    await userEvent.upload(input, new File([risky.text], risky.name, { type: 'application/json' }));
    await waitFor(() => {
      expect(server.calls('variables.importComponent')).toHaveLength(1);
    });
    act(() => {
      server.answer('variables.importComponent', { ok: true, ref: 'component:r', name: 'Risky' });
    });
    expect(await screen.findByText('Imported as Risky')).toBeTruthy();
    expect(screen.getByText(/Removed when shown: .*script/)).toBeTruthy();
    const note = screen.getByText(/Removed when shown: .*script/).closest('[role="status"]');
    if (!(note instanceof HTMLElement)) throw new Error('no import note');
    await userEvent.click(within(note).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Removed when shown: .*script/)).toBeNull();
  });

  it('Discard on an unsaved draft closes it and stores nothing', async () => {
    const { server } = await open();
    await newDraft('Glow');
    await answerPreview(server);
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('table')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Glow' })).toBeNull();
    expect(server.calls('variables.createComponent')).toHaveLength(0);
  });

  it("the editor's menu offers Duplicate, which opens an unsaved copy", async () => {
    const { server } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Sub goal' }));
    await answerPreview(server);
    await userEvent.click(screen.getByRole('button', { name: 'Sub goal actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    expect(await screen.findByRole('heading', { name: 'Sub goal copy' })).toBeTruthy();
    expect(server.calls('variables.createComponent')).toHaveLength(0);
  });

  it('Rename says a name is taken as it is typed', async () => {
    const { server } = await open();
    await rowMenu('Sub goal');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename component' });
    const name = within(dialog).getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'counter');
    expect(within(dialog).getByText('A component with this name exists.')).toBeTruthy();
    await userEvent.type(name, '{Enter}');
    expect(server.calls('variables.renameComponent')).toHaveLength(0);
  });
});
