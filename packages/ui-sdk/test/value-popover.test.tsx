import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  ValuePopover,
  type MissingChoices,
  type ValueGroup,
  type ValuePopoverProps,
} from '../src/index.ts';
import { renderWithPetal } from './render.tsx';

const groups: ValueGroup[] = [
  {
    label: 'Command',
    crumb: 'Command',
    nodes: [
      {
        expr: 'user',
        key: 'user',
        label: 'User',
        type: { kind: 'viewer' },
        optional: false,
        children: [
          {
            expr: 'user.displayName',
            key: 'displayName',
            label: 'Display name',
            description: 'The name as it shows in chat.',
            type: { kind: 'text' },
            optional: false,
            children: [],
          },
        ],
      },
      {
        expr: 'hugs',
        key: 'hugs',
        label: 'Hugs',
        type: { kind: 'number', integer: true },
        optional: false,
        children: [],
      },
      {
        expr: 'live',
        key: 'live',
        label: 'Live',
        type: { kind: 'yesno' },
        optional: false,
        children: [],
      },
      {
        expr: 'target',
        key: 'target',
        label: 'Target',
        type: { kind: 'viewer' },
        optional: true,
        children: [],
      },
    ],
  },
  {
    label: 'Viewers',
    crumb: 'Viewers',
    nodes: [
      {
        expr: 'viewers.balance',
        key: 'balance',
        label: 'Balance',
        type: { kind: 'number', integer: true },
        optional: false,
        children: [],
        inputs: [{ name: 'viewer', label: 'Viewer', type: { kind: 'viewer' }, optional: false }],
      },
    ],
  },
];

const textMissing: MissingChoices = { kind: 'text' };

function Harness({
  initial,
  onChange,
  props,
}: {
  initial: string;
  onChange: (source: string) => void;
  props: Partial<ValuePopoverProps>;
}) {
  const [source, setSource] = useState(initial);
  return (
    <ValuePopover
      source={source}
      onChange={(next) => {
        setSource(next);
        onChange(next);
      }}
      onRemove={() => undefined}
      groups={groups}
      samples={{ hugs: 12, user: { displayName: 'Robin' } }}
      type={() => true}
      missing={textMissing}
      open
      onOpenChange={() => undefined}
      trigger={<button type="button">Open</button>}
      {...props}
    />
  );
}

function renderPopover(initial: string, props: Partial<ValuePopoverProps> = {}) {
  const onChange = vi.fn();
  renderWithPetal(<Harness initial={initial} onChange={onChange} props={props} />);
  return { onChange, popover: screen.getByRole('dialog') };
}

describe('ValuePopover', () => {
  it('names the value by its breadcrumb and type, its description and path in a toggletip', async () => {
    const { popover } = renderPopover('user.displayName');
    expect(popover.getAttribute('aria-label')).toBe('Command > User > Display name');
    await userEvent.click(
      within(popover).getByRole('button', { name: 'About Command > User > Display name' }),
    );
    expect(await screen.findByText('The name as it shows in chat.')).toBeTruthy();
    expect(screen.getAllByText('user.displayName').length).toBeGreaterThan(0);
  });

  it('sets a value input, under "Of" for one viewer, and asks for a missing one', async () => {
    const { onChange, popover } = renderPopover('viewers.balance');
    expect(within(popover).getByRole('heading', { name: 'Of' })).toBeTruthy();
    expect(within(popover).getByText('Needs viewer')).toBeTruthy();
    await userEvent.selectOptions(
      within(popover).getByRole('combobox', { name: 'Viewer' }),
      'target',
    );
    expect(onChange).toHaveBeenLastCalledWith('viewers.balance viewer=target');
    expect(within(popover).queryByText('Needs viewer')).toBeNull();
  });

  it('shows the sample, then each format with its result', () => {
    const { popover } = renderPopover("hugs | count 'hug' 'hugs' | upper");
    const results = within(popover)
      .getAllByRole('status')
      .map((output) => output.textContent);
    expect(results).toEqual(['12', '12 hugs', '12 HUGS']);
  });

  it('has no Show As in a setting', () => {
    const { popover } = renderPopover('hugs', {
      missing: { kind: 'setting', ifMissing: 'stop', optional: false, onChange: vi.fn() },
    });
    expect(within(popover).queryByRole('heading', { name: 'Show As' })).toBeNull();
    expect(within(popover).queryByRole('button', { name: 'Add format' })).toBeNull();
  });

  it('edits the words of a format, keeping the last word while one is empty', async () => {
    const { onChange, popover } = renderPopover("hugs | count 'hug' 'hugs'");
    const many = within(popover).getByRole('textbox', { name: 'Many' });
    await userEvent.clear(many);
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.type(many, 'cuddles');
    expect(onChange).toHaveBeenLastCalledWith("hugs | count 'hug' 'cuddles'");
  });

  it('edits the range of a random number, writing only a valid one', async () => {
    const { onChange, popover } = renderPopover('random 1 6');
    const to = within(popover).getByRole('textbox', { name: 'To' });
    await userEvent.clear(to);
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.type(to, '20');
    expect(onChange).toHaveBeenLastCalledWith('random 1 20');
  });

  it('edits the texts of a pick', async () => {
    const { onChange, popover } = renderPopover("pick 'a' 'b'");
    await userEvent.type(within(popover).getByRole('textbox', { name: 'Texts' }), 'c{Enter}');
    expect(onChange).toHaveBeenLastCalledWith("pick 'a' 'b' 'c'");
  });

  it('separates the number of a count, keeping it while the words change', async () => {
    const { onChange, popover } = renderPopover("hugs | count 'hug' 'hugs'");
    await userEvent.click(within(popover).getByRole('checkbox', { name: 'With separators' }));
    expect(onChange).toHaveBeenLastCalledWith("hugs | count 'hug' 'hugs' 'separated'");
    await userEvent.type(within(popover).getByRole('textbox', { name: 'Many' }), '!');
    expect(onChange).toHaveBeenLastCalledWith("hugs | count 'hug' 'hugs!' 'separated'");
    await userEvent.click(within(popover).getByRole('checkbox', { name: 'With separators' }));
    expect(onChange).toHaveBeenLastCalledWith("hugs | count 'hug' 'hugs!'");
  });

  it('has no If missing for values that are always there (functions, now)', () => {
    for (const source of ['random 1 6', "pick 'a'", 'now']) {
      const { popover } = renderPopover(source);
      expect(within(popover).queryByRole('combobox', { name: 'If missing' })).toBeNull();
      cleanup();
    }
  });

  it('moves and removes formats from their menu', async () => {
    const { onChange, popover } = renderPopover('hugs | number | upper');
    await userEvent.click(within(popover).getByRole('button', { name: 'Format 2 options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move up' }));
    expect(onChange).toHaveBeenLastCalledWith('hugs | upper | number');
    await userEvent.click(within(popover).getByRole('button', { name: 'Format 1 options' }));
    expect(
      (await screen.findByRole('menuitem', { name: 'Move up' })).getAttribute('aria-disabled'),
    ).toBe('true');
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(onChange).toHaveBeenLastCalledWith('hugs | number');
  });

  it('adds a format that fits the end of the chain', async () => {
    const { onChange, popover } = renderPopover('hugs');
    await userEvent.click(within(popover).getByRole('button', { name: 'Add format' }));
    const menu = await screen.findByRole('dialog', { name: 'Formats' });
    const names = within(menu)
      .getAllByRole('option')
      .map((option) => option.getAttribute('aria-label'));
    expect(names).toEqual(['With separators', 'Duration', 'With a word', 'Word for the count']);
    await userEvent.click(within(menu).getByRole('option', { name: 'With a word' }));
    expect(onChange).toHaveBeenLastCalledWith("hugs | count 'item' 'items'");
  });

  it('puts the focus on the first word of a word format it adds', async () => {
    const { popover } = renderPopover('hugs');
    await userEvent.click(within(popover).getByRole('button', { name: 'Add format' }));
    const menu = await screen.findByRole('dialog', { name: 'Formats' });
    await userEvent.click(within(menu).getByRole('option', { name: 'With a word' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(within(popover).getByRole('textbox', { name: 'One' }));
    });
  });

  it('opens with the focus below its header, not on the (i)', async () => {
    const { popover } = renderPopover('hugs');
    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(popover).getByRole('button', { name: 'Add format' }),
      );
    });
  });

  it('offers no format where none fits', () => {
    const { popover } = renderPopover('live');
    expect(within(popover).queryByRole('button', { name: 'Add format' })).toBeNull();
  });

  it('offers Include the number only when the field can merge it', async () => {
    const onIncludeNumber = vi.fn();
    const { popover } = renderPopover("hugs | plural 'hug' 'hugs'", { onIncludeNumber });
    await userEvent.click(within(popover).getByRole('button', { name: 'Include the number' }));
    expect(onIncludeNumber).toHaveBeenCalled();
  });

  it('uses a text when missing, and leaves it empty again', async () => {
    const { onChange, popover } = renderPopover('user.displayName | upper');
    const select = within(popover).getByRole('combobox', { name: 'If missing' });
    await userEvent.selectOptions(select, 'use');
    await userEvent.type(within(popover).getByRole('textbox', { name: 'Text if missing' }), 'x');
    expect(onChange).toHaveBeenLastCalledWith("user.displayName ?? 'x' | upper");
    await userEvent.selectOptions(select, 'empty');
    expect(onChange).toHaveBeenLastCalledWith('user.displayName | upper');
  });

  it('stops the flow only for a text that is just this value', async () => {
    const stop = vi.fn();
    const { onChange, popover } = renderPopover("user.displayName ?? 'x'", {
      missing: { kind: 'text', stop: { value: false, allowed: true, onChange: stop } },
    });
    await userEvent.selectOptions(
      within(popover).getByRole('combobox', { name: 'If missing' }),
      'stop',
    );
    expect(stop).toHaveBeenCalledWith(true);
    expect(onChange).toHaveBeenLastCalledWith('user.displayName');
  });

  it('disables Stop the flow when the text has more than this value', () => {
    const { popover } = renderPopover('user.displayName', {
      missing: { kind: 'text', stop: { value: false, allowed: false, onChange: vi.fn() } },
    });
    const stop = within(popover)
      .getAllByRole<HTMLOptionElement>('option')
      .find((option) => option.value === 'stop');
    expect(stop?.disabled).toBe(true);
  });

  it('offers Leave empty for optional settings only', async () => {
    const onIfMissing = vi.fn();
    const required = renderPopover('target', {
      missing: { kind: 'setting', ifMissing: 'stop', optional: false, onChange: onIfMissing },
    });
    expect(
      within(required.popover)
        .getAllByRole<HTMLOptionElement>('option')
        .map((option) => option.value),
    ).toEqual(['stop']);
    required.popover.remove();
    const optional = renderPopover('target', {
      missing: { kind: 'setting', ifMissing: 'stop', optional: true, onChange: onIfMissing },
    });
    await userEvent.selectOptions(
      within(optional.popover).getByRole('combobox', { name: 'If missing' }),
      'empty',
    );
    expect(onIfMissing).toHaveBeenCalledWith('empty');
  });

  it('removes the value', async () => {
    const onRemove = vi.fn();
    const { popover } = renderPopover('hugs', { onRemove });
    await userEvent.click(within(popover).getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalled();
  });

  it('changes the value, keeping the formats that fit and the fallback', async () => {
    const { onChange, popover } = renderPopover("user.displayName ?? 'x' | upper");
    await userEvent.click(within(popover).getByRole('button', { name: 'Change value...' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'Hugs' }));
    expect(onChange).toHaveBeenLastCalledWith("hugs ?? 'x'");
  });

  it('closes on Escape', async () => {
    const onOpenChange = vi.fn();
    renderPopover('hugs', { onOpenChange });
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
