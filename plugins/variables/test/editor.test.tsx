// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import type { SavedComponent } from '../src/component/index.ts';
import { ComponentEditor } from '../src/panel/ComponentEditor.tsx';
import { subGoal } from './component/fixtures.ts';

const stored: SavedComponent = {
  ...subGoal,
  name: 'Sub goal',
  slots: subGoal.slots.filter((slot) => slot.id !== 'g'),
  markup: '<span class="count">{current}</span>',
  modes: [{ name: 'normal', when: [] }],
};

async function open(component: SavedComponent = stored) {
  const onBack = vi.fn();
  const ui = renderPluginUi(
    <ComponentEditor
      target={{ kind: 'saved', ref: 'component:sg' }}
      component={component}
      readOnly={false}
      usedBy={[]}
      onBack={onBack}
      onCreated={() => undefined}
      onCopy={() => undefined}
      onRename={() => undefined}
      onDelete={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(ui.server.calls('core.themeTokens').length).toBeGreaterThan(0);
  });
  act(() => {
    ui.server.answer('core.themeTokens', { surface: '#123456', text: '#ffffff' });
    ui.server.answer('core.themeOptions', [{ value: 'petal', label: 'Petal' }]);
  });
  return { ...ui, onBack };
}

const definitions = [
  { name: 'text', kind: 'color', group: 'colors' },
  { name: 'accent', kind: 'color', group: 'colors' },
  { name: 'size', kind: 'size', group: 'sizes' },
  { name: 'font-body', kind: 'font', group: 'fonts' },
  { name: 'heart', kind: 'other', group: 'own' },
];

/** Opens the CSS tab and answers the token definitions. */
async function openCss(ui: Awaited<ReturnType<typeof open>>) {
  await userEvent.click(screen.getByRole('tab', { name: 'CSS' }));
  await waitFor(() => {
    expect(ui.server.calls('core.themeTokenDefinitions').length).toBeGreaterThan(0);
  });
  act(() => {
    ui.server.answer('core.themeTokenDefinitions', definitions);
  });
}

const markup = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Markup' });
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
const previewRoot = () =>
  document
    .querySelector('[data-testid="component-frame"]')
    ?.shadowRoot?.querySelector<HTMLElement>('.pb-root');

const type = async (field: HTMLElement, text: string) => {
  await userEvent.clear(field);
  await userEvent.click(field);
  await userEvent.paste(text);
};

describe('component editor', () => {
  it('names unknown slots in the markup and blocks saving', async () => {
    await open();
    await type(markup(), '<b>{current} : {goal}</b>');
    expect(screen.getByText('Unknown slot "goal"')).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  it('inserts a slot at the cursor, or at the end', async () => {
    const { unmount } = await open({ ...stored, markup: '<b></b>' });
    markup().focus();
    markup().setSelectionRange(3, 3);
    fireEvent.select(markup());
    await userEvent.click(screen.getByRole('button', { name: 'Insert slot' }));
    let picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'current' }));
    expect(markup().value).toBe('<b>{current}</b>');
    unmount();
    await open({ ...stored, markup: 'x' });
    await userEvent.click(screen.getByRole('button', { name: 'Insert slot' }));
    picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'current' }));
    expect(markup().value).toBe('x{current}');
  });

  it('inserts at the end after switching tabs', async () => {
    await open({ ...stored, markup: 'x' });
    await userEvent.click(markup());
    await userEvent.click(screen.getByRole('tab', { name: 'CSS' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Markup' }));
    await userEvent.click(screen.getByRole('button', { name: 'Insert slot' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'current' }));
    expect(markup().value).toBe('x{current}');
  });

  it('inserts a slot with a format', async () => {
    await open({ ...stored, markup: '' });
    await userEvent.click(screen.getByRole('button', { name: 'Insert slot' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('button', { name: 'Format current' }));
    await userEvent.click(within(picker).getByRole('button', { name: /^plural/ }));
    await userEvent.type(within(picker).getByRole('textbox', { name: 'One' }), 'sub');
    await userEvent.type(within(picker).getByRole('textbox', { name: 'Other' }), 'subs');
    await userEvent.click(within(picker).getByRole('button', { name: 'Insert' }));
    expect(markup().value).toBe("{current | plural 'sub' 'subs'}");
    expect(screen.queryByRole('list', { name: 'Problems' })).toBeNull();
  });

  it('adds and renames a slot, rewriting the markup', async () => {
    await open();
    await type(markup(), '<b>{current} : {goal}</b>');
    await userEvent.click(screen.getByRole('tab', { name: 'Slots & Modes' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add slot' }));
    await type(screen.getByLabelText('Slot 3 name'), 'goal');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('tab', { name: 'Markup' }));
    expect(screen.queryByText('Unknown slot "goal"')).toBeNull();
    expect(save().disabled).toBe(false);
    await userEvent.click(screen.getByRole('tab', { name: 'Slots & Modes' }));
    await type(screen.getByLabelText('Slot 3 name'), 'target');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('tab', { name: 'Markup' }));
    expect(markup().value).toBe('<b>{current} : {target}</b>');
  });

  it('discard also resets a renamed slot name', async () => {
    await open();
    await userEvent.click(screen.getByRole('tab', { name: 'Slots & Modes' }));
    await type(screen.getByLabelText('Slot 1 name'), 'subs');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText<HTMLInputElement>('Slot 1 name').value).toBe('current');
  });

  it('previews modes by condition, or a forced mode', async () => {
    await open({ ...subGoal, name: 'Sub goal' });
    await waitFor(() => {
      expect(previewRoot()?.dataset.mode).toBe('normal');
    });
    await type(screen.getByLabelText('Sample for current'), '10');
    await type(screen.getByLabelText('Sample for goal'), '10');
    await waitFor(() => {
      expect(previewRoot()?.dataset.mode).toBe('reached');
    });
    await userEvent.selectOptions(screen.getByLabelText('Mode'), 'hype');
    await waitFor(() => {
      expect(previewRoot()?.dataset.mode).toBe('hype');
    });
  });

  it('saves the draft and discards back to the stored version', async () => {
    const { server } = await open();
    await type(markup(), '<i>{current}</i>');
    await userEvent.click(save());
    await waitFor(() => {
      expect(server.calls('variables.updateComponent')).toHaveLength(1);
    });
    expect(server.calls('variables.updateComponent')[0]?.input).toMatchObject({
      ref: 'component:sg',
      markup: '<i>{current}</i>',
    });
    act(() => {
      server.answer('variables.updateComponent', { ok: true });
    });
    await type(markup(), '<u>{current}</u>');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(markup().value).toBe(stored.markup);
  });

  it('tabs are a tab list named Component code', async () => {
    await open();
    const tabs = screen.getByRole('tablist', { name: 'Component code' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['Markup', 'CSS', 'Slots & Modes']);
  });

  it('unknown tokens are listed and Save stays possible', async () => {
    const ui = await open();
    await openCss(ui);
    const css = screen.getByRole('textbox', { name: 'CSS' });
    await type(css, '.pb-root { color: var(--theme-glwo); background: var(--theme-accent); }');
    expect(await screen.findByText('Unknown token: --theme-glwo')).toBeTruthy();
    expect(screen.queryByText('Unknown token: --theme-accent')).toBeNull();
    expect(save().disabled).toBe(false);
  });

  it('Insert token inserts var(--theme-accent) at the cursor', async () => {
    const ui = await open({ ...stored, css: '.a { color: ; }' });
    await openCss(ui);
    const css = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'CSS' });
    css.focus();
    css.setSelectionRange(12, 12);
    fireEvent.select(css);
    await userEvent.click(screen.getByRole('button', { name: 'Insert token' }));
    const picker = await screen.findByRole('dialog', { name: 'Theme tokens' });
    await userEvent.click(within(picker).getByRole('option', { name: 'accent' }));
    expect(css.value).toBe('.a { color: var(--theme-accent); }');
    await waitFor(() => {
      expect(document.activeElement).toBe(css);
    });
    expect(css.selectionStart).toBe(12 + 'var(--theme-accent)'.length);
  });

  it('Insert token groups as Stream themes does', async () => {
    const ui = await open();
    await openCss(ui);
    await userEvent.click(screen.getByRole('button', { name: 'Insert token' }));
    const picker = await screen.findByRole('dialog', { name: 'Theme tokens' });
    for (const name of ['Colors', 'Fonts', 'Sizes', 'Own Tokens']) {
      expect(within(picker).getByRole('group', { name })).toBeTruthy();
    }
    // Groups without tokens (Spacing, Radius here) are left out.
    expect(within(picker).queryByRole('group', { name: 'Spacing' })).toBeNull();
    expect(within(picker).queryByRole('group', { name: 'Radius' })).toBeNull();
  });

  it("typing a sample keeps the preview's root element", async () => {
    await open();
    await waitFor(() => {
      expect(previewRoot()).toBeTruthy();
    });
    const root = previewRoot();
    await userEvent.type(screen.getByLabelText('Sample for current'), '7');
    expect(previewRoot()).toBe(root);
  });

  it('the preview stage has contain: paint', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/panel.module.css'), 'utf8');
    const stage = /\.stage \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(stage).toContain('contain: paint');
  });

  it('sample field reads Sample for value', async () => {
    await open({
      ...stored,
      slots: [{ id: 'v', name: 'value', type: 'number', sample: '1' }],
      markup: '{value}',
    });
    expect(screen.getByLabelText('Sample for value')).toBeTruthy();
  });

  it('puts the theme tokens on the preview stage', async () => {
    await open();
    await waitFor(() => {
      expect(screen.getByTestId('preview-stage').style.getPropertyValue('--theme-surface')).toBe(
        '#123456',
      );
    });
  });

  it('says when the theme tokens could not be loaded', async () => {
    const ui = await open();
    await userEvent.click(screen.getByRole('tab', { name: 'CSS' }));
    await waitFor(() => {
      expect(ui.server.calls('core.themeTokenDefinitions').length).toBeGreaterThan(0);
    });
    act(() => {
      ui.server.fail('core.themeTokenDefinitions', 'internal', 'boom');
    });
    expect(await screen.findByText("Couldn't load the theme tokens.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Insert token' })).toBeNull();
  });
});
