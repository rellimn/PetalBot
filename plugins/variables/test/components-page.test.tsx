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

const card = (title: string) => {
  const heading = screen.getByRole('heading', { name: title });
  const section = heading.closest('section');
  if (section === null) throw new Error(`no card ${title}`);
  return within(section);
};

describe('components page', () => {
  it('lists built-ins first, read-only, and guards components in use', async () => {
    await open();
    const titles = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(titles.indexOf('Counter')).toBeLessThan(titles.indexOf('Sub goal'));
    expect(card('Counter').getByText('Built-in (read-only)')).toBeTruthy();
    expect(card('Counter').queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(card('Sub goal').getByText('Used by: Hydrate')).toBeTruthy();
    expect(
      card('Sub goal').getByRole<HTMLButtonElement>('button', { name: 'Delete' }).disabled,
    ).toBe(true);
  });

  it('makes a copy of a built-in and opens it in the editor', async () => {
    const { server } = await open();
    await userEvent.click(card('Counter').getByRole('button', { name: 'Make a copy to edit' }));
    await waitFor(() => {
      expect(server.calls('variables.createComponent')).toHaveLength(1);
    });
    expect(server.calls('variables.createComponent')[0]?.input).toMatchObject({
      name: 'Counter copy',
      markup: BUILTINS[0]?.component.markup,
    });
    act(() => {
      server.answer('variables.createComponent', { ok: true, ref: 'component:new' });
    });
    expect(await screen.findByRole('button', { name: 'Markup' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Markup').value).toBe(
      BUILTINS[0]?.component.markup,
    );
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
});
