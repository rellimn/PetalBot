// @vitest-environment jsdom
import { act, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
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
    <ComponentEditor componentRef="component:sg" component={component} onBack={onBack} />,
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

const markup = () => screen.getByLabelText<HTMLTextAreaElement>('Markup');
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

  it('adds and renames a slot, rewriting the markup', async () => {
    await open();
    await type(markup(), '<b>{current} : {goal}</b>');
    await userEvent.click(screen.getByRole('button', { name: 'Slots & modes' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add slot' }));
    await type(screen.getByLabelText('Slot 3 name'), 'goal');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('button', { name: 'Markup' }));
    expect(screen.queryByText('Unknown slot "goal"')).toBeNull();
    expect(save().disabled).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Slots & modes' }));
    await type(screen.getByLabelText('Slot 3 name'), 'target');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('button', { name: 'Markup' }));
    expect(markup().value).toBe('<b>{current} : {target}</b>');
  });

  it('discard also resets a renamed slot name', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Slots & modes' }));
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
    await type(screen.getByLabelText('current value'), '10');
    await type(screen.getByLabelText('goal value'), '10');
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
    await type(markup(), '<u>{current}</u>');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(markup().value).toBe(stored.markup);
  });

  it('puts the theme tokens on the preview stage', async () => {
    await open();
    await waitFor(() => {
      expect(screen.getByTestId('preview-stage').style.getPropertyValue('--theme-surface')).toBe(
        '#123456',
      );
    });
  });
});
