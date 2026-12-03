import { act, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button, ValuePicker, type ValueGroup, type ValuePickerProps } from '../src/index.ts';
import { renderWithPetal } from './render.tsx';

const leaf = (expr: string, type: ValueGroup['nodes'][number]['type']) => ({
  expr,
  key: expr.split('.').at(-1) ?? expr,
  type,
  optional: false,
  children: [],
});

const groups: ValueGroup[] = [
  {
    label: 'Trigger',
    nodes: [
      leaf('count', { kind: 'number', integer: true }),
      leaf('name', { kind: 'text' }),
      {
        ...leaf('who', { kind: 'viewer' }),
        children: [{ ...leaf('who.displayName', { kind: 'text' }), label: 'Display name' }],
      },
      leaf('live', { kind: 'yesno' }),
    ],
  },
];

/** A tree whose parent doesn't fit text but leads to values that do. */
const nested: ValueGroup[] = [
  {
    label: 'Chat message',
    nodes: [
      { ...leaf('message.text', { kind: 'text' }), label: 'Text', description: 'What was written' },
      {
        ...leaf('message.replyTo', { kind: 'object', fields: {} }),
        label: 'Reply to',
        children: [
          {
            ...leaf('message.replyTo.user', { kind: 'object', fields: {} }),
            label: 'User',
            children: [
              {
                ...leaf('message.replyTo.user.displayName', { kind: 'text' }),
                label: 'Display name',
              },
            ],
          },
        ],
      },
    ],
  },
  {
    label: 'Earlier Steps',
    nodes: [
      {
        ...leaf('steps.#a', { kind: 'object', fields: {} }),
        label: 'Find the hugged',
        children: [{ ...leaf('steps.#a.displayName', { kind: 'text' }), label: 'Display name' }],
      },
    ],
  },
];

const search = (picker: HTMLElement) =>
  within(picker).getByRole('combobox', { name: 'Search values' });
const highlighted = (picker: HTMLElement) => {
  const id = search(picker).getAttribute('aria-activedescendant') ?? '';
  return document.getElementById(id)?.getAttribute('aria-label');
};

async function open(props: Partial<ValuePickerProps> = {}) {
  const onPick = vi.fn();
  render(
    <ValuePicker
      groups={groups}
      type={() => true}
      display={(expr) => expr}
      onPick={onPick}
      trigger={<Button>Insert value</Button>}
      {...props}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
  return { onPick, picker: await screen.findByRole('dialog', { name: 'Values' }) };
}

describe('ValuePicker', () => {
  it('inserts a value with one click', async () => {
    const { onPick, picker } = await open({ formats: true });
    await userEvent.click(within(picker).getByRole('option', { name: 'count' }));
    expect(onPick).toHaveBeenCalledWith('count', undefined);
    expect(screen.queryByRole('dialog', { name: 'Values' })).toBeNull();
  });

  it('picks the only match with Enter', async () => {
    const { onPick, picker } = await open({ groups: nested, type: { kind: 'text' } });
    await userEvent.type(search(picker), 'written{Enter}');
    expect(onPick).toHaveBeenCalledWith('message.text', undefined);
  });

  it('moves the highlight with ArrowDown and picks it with Enter', async () => {
    const { onPick, picker } = await open();
    expect(highlighted(picker)).toBe('count');
    await userEvent.keyboard('{ArrowDown}');
    expect(highlighted(picker)).toBe('name');
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowDown}{Enter}');
    expect(onPick).toHaveBeenCalledWith('name', undefined);
  });

  it("expands a parent that doesn't fit instead of picking it", async () => {
    const { onPick, picker } = await open({ groups: nested, type: { kind: 'text' } });
    expect(within(picker).queryByRole('option', { name: 'Reply to > User' })).toBeNull();
    await userEvent.keyboard('{ArrowDown}');
    expect(highlighted(picker)).toBe('Reply to');
    await userEvent.keyboard('{Enter}');
    expect(onPick).not.toHaveBeenCalled();
    expect(within(picker).getByRole('option', { name: 'Reply to > User' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Values' })).toBeTruthy();
  });

  it('expands with ArrowRight and collapses with ArrowLeft', async () => {
    const { picker } = await open({ groups: nested, type: { kind: 'text' } });
    await userEvent.keyboard('{ArrowDown}{ArrowRight}');
    const parent = within(picker).getByRole('option', { name: 'Reply to' });
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    await userEvent.keyboard('{ArrowDown}');
    expect(highlighted(picker)).toBe('Reply to > User');
    await userEvent.keyboard('{ArrowLeft}');
    expect(highlighted(picker)).toBe('Reply to');
    await userEvent.keyboard('{ArrowLeft}');
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    expect(within(picker).queryByRole('option', { name: 'Reply to > User' })).toBeNull();
  });

  it('toggles a parent on click', async () => {
    const { onPick, picker } = await open({ groups: nested, type: { kind: 'text' } });
    await userEvent.click(within(picker).getByRole('option', { name: 'Reply to' }));
    expect(within(picker).getByRole('option', { name: 'Reply to > User' })).toBeTruthy();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('keeps the keyboard in the search box after a click on a row', async () => {
    const { picker } = await open({ groups: nested, type: { kind: 'text' } });
    await userEvent.click(within(picker).getByRole('option', { name: 'Reply to' }));
    expect(document.activeElement).toBe(search(picker));
    await userEvent.keyboard('{ArrowDown}');
    expect(highlighted(picker)).toBe('Reply to > User');
  });

  it('searches descriptions and group names, naming rows by their trail', async () => {
    const { picker } = await open({ groups: nested, type: { kind: 'text' } });
    await userEvent.type(search(picker), 'written');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.getAttribute('aria-label')),
    ).toEqual(['Text, Chat message']);
    await userEvent.clear(search(picker));
    await userEvent.type(search(picker), 'display');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.getAttribute('aria-label')),
    ).toEqual([
      'Reply to > User > Display name, Chat message',
      'Find the hugged > Display name, Earlier Steps',
    ]);
    await userEvent.clear(search(picker));
    await userEvent.type(search(picker), 'earlier');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.getAttribute('aria-label')),
    ).toEqual(['Find the hugged > Display name, Earlier Steps']);
  });

  it('says when nothing matches', async () => {
    const { picker } = await open();
    await userEvent.type(search(picker), 'zzz');
    expect(within(picker).queryAllByRole('option')).toEqual([]);
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: 'Values' })).toBeTruthy();
  });

  it('names the search box', async () => {
    const { picker } = await open({ searchLabel: 'Search slots' });
    expect(within(picker).getByRole('combobox', { name: 'Search slots' })).toBeTruthy();
  });

  it('offers formats that fit the value', async () => {
    const { picker } = await open({ formats: true });
    expect(within(picker).getByRole('button', { name: 'Format count' })).toBeTruthy();
    expect(within(picker).getByRole('button', { name: 'Format name' })).toBeTruthy();
    expect(within(picker).getByRole('button', { name: 'Format who' })).toBeTruthy();
    expect(within(picker).queryByRole('button', { name: 'Format live' })).toBeNull();
  });

  it('offers no formats unless asked', async () => {
    const { picker } = await open();
    expect(within(picker).queryByRole('button', { name: /^Format / })).toBeNull();
  });

  it('inserts a value with a format', async () => {
    const { onPick, picker } = await open({ formats: true });
    await userEvent.click(within(picker).getByRole('button', { name: 'Format count' }));
    expect(within(picker).getByRole('heading', { name: 'Format count' })).toBeTruthy();
    expect(within(picker).getByRole('button', { name: /^number 1,234/ })).toBeTruthy();
    expect(within(picker).getByRole('button', { name: /^plural 1 sub \/ 2 subs/ })).toBeTruthy();
    await userEvent.click(within(picker).getByRole('button', { name: /^duration 2m 5s/ }));
    expect(onPick).toHaveBeenCalledWith('count', { name: 'duration', args: [] });
  });

  it('asks for the two plural words', async () => {
    const { onPick, picker } = await open({ formats: true });
    await userEvent.click(within(picker).getByRole('button', { name: 'Format count' }));
    await userEvent.click(within(picker).getByRole('button', { name: /^plural/ }));
    const insert = within(picker).getByRole('button', { name: 'Insert' });
    expect(insert.hasAttribute('disabled')).toBe(true);
    await userEvent.type(within(picker).getByRole('textbox', { name: 'One' }), 'sub');
    expect(insert.hasAttribute('disabled')).toBe(true);
    await userEvent.type(within(picker).getByRole('textbox', { name: 'Other' }), 'subs');
    await userEvent.click(insert);
    expect(onPick).toHaveBeenCalledWith('count', { name: 'plural', args: ['sub', 'subs'] });
  });

  it('goes back from the format list', async () => {
    const { onPick, picker } = await open({ formats: true });
    await userEvent.click(within(picker).getByRole('button', { name: 'Format name' }));
    await userEvent.click(within(picker).getByRole('button', { name: 'Back' }));
    expect(within(picker).getByRole('option', { name: 'count' })).toBeTruthy();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('moves focus into the format step and back to its button', async () => {
    const { picker } = await open({ formats: true });
    const button = within(picker).getByRole('button', { name: 'Format count' });
    await userEvent.click(button);
    expect(document.activeElement).toBe(
      within(picker).getByRole('heading', { name: 'Format count' }),
    );
    await userEvent.click(within(picker).getByRole('button', { name: 'Back' }));
    expect(document.activeElement).toBe(button);
  });

  it('focuses One for plural, and Enter inserts', async () => {
    const { onPick, picker } = await open({ formats: true });
    await userEvent.click(within(picker).getByRole('button', { name: 'Format count' }));
    await userEvent.click(within(picker).getByRole('button', { name: /^plural/ }));
    expect(document.activeElement).toBe(within(picker).getByRole('textbox', { name: 'One' }));
    await userEvent.keyboard('sub');
    await userEvent.type(within(picker).getByRole('textbox', { name: 'Other' }), 'subs{Enter}');
    expect(onPick).toHaveBeenCalledWith('count', { name: 'plural', args: ['sub', 'subs'] });
  });
});

describe('ValuePicker input step', () => {
  const balance = (initial?: string) => ({
    ...leaf('currency.balance', { kind: 'number', integer: true }),
    key: 'balance',
    inputs: [
      {
        name: 'viewer',
        label: 'Viewer',
        type: { kind: 'viewer' } as const,
        optional: false,
        ...(initial === undefined ? {} : { initial }),
      },
      {
        name: 'currency',
        label: 'Currency',
        type: { kind: 'text', choice: 'currency.currencyChoices' } as const,
        optional: true,
      },
    ],
  });
  const withInputs = (initial?: string): ValueGroup[] => [
    {
      label: 'Trigger',
      nodes: [
        leaf('raid.from', { kind: 'viewer' }),
        leaf('user', { kind: 'viewer' }),
        leaf('raid.viewers', { kind: 'number', integer: true }),
      ],
    },
    { label: 'Currency', nodes: [balance(initial)] },
  ];

  async function openWithInputs(initial?: string, formats = false) {
    const onPick = vi.fn();
    const { socket } = renderWithPetal(
      <ValuePicker
        formats={formats}
        groups={withInputs(initial)}
        type={() => true}
        display={(expr) => expr}
        onPick={onPick}
        trigger={<Button>Insert value</Button>}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    return { onPick, picker, socket };
  }

  it('lists values with inputs and opens their input step', async () => {
    const { picker } = await openWithInputs();
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    expect(within(picker).getByRole('heading', { name: 'currency.balance' })).toBeTruthy();
    expect(within(picker).getByRole('combobox', { name: 'Viewer' })).toBeTruthy();
    expect(within(picker).getByRole('combobox', { name: 'Currency' })).toBeTruthy();
  });

  it('starts rows with what the picker can guess', async () => {
    const { onPick, picker } = await openWithInputs('user');
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    await userEvent.click(within(picker).getByRole('button', { name: 'Insert' }));
    expect(onPick).toHaveBeenCalledWith('currency.balance', undefined);
  });

  it('inserts the chosen inputs, choices by label', async () => {
    const { onPick, picker, socket } = await openWithInputs('user');
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    act(() => {
      socket.answer('rpc', [
        { value: 'c1', label: 'Spring Petals' },
        { value: 'c9', label: 'Old Petals', hidden: true },
      ]);
    });
    await userEvent.selectOptions(
      within(picker).getByRole('combobox', { name: 'Viewer' }),
      'raid.from',
    );
    await within(picker).findByRole('option', { name: 'Spring Petals' });
    expect(within(picker).queryByRole('option', { name: 'Old Petals' })).toBeNull();
    await userEvent.selectOptions(
      within(picker).getByRole('combobox', { name: 'Currency' }),
      'Spring Petals',
    );
    await userEvent.click(within(picker).getByRole('button', { name: 'Insert' }));
    expect(onPick).toHaveBeenCalledWith(
      "currency.balance viewer=raid.from currency='Spring Petals'",
      undefined,
    );
  });

  it('formats a value with its chosen inputs', async () => {
    const { onPick, picker } = await openWithInputs('user', true);
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    await userEvent.selectOptions(
      within(picker).getByRole('combobox', { name: 'Viewer' }),
      'raid.from',
    );
    await userEvent.click(within(picker).getByRole('button', { name: 'Format...' }));
    await userEvent.click(within(picker).getByRole('button', { name: /^number 1,234/ }));
    expect(onPick).toHaveBeenCalledWith('currency.balance viewer=raid.from', {
      name: 'number',
      args: [],
    });
  });

  it('keeps Insert disabled while a required input has no value', async () => {
    const { picker } = await openWithInputs();
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    expect(within(picker).getByRole('button', { name: 'Insert' })).toHaveProperty('disabled', true);
  });

  it('says when the flow has nothing of the input type', async () => {
    renderWithPetal(
      <ValuePicker
        groups={[{ label: 'Currency', nodes: [balance()] }]}
        type={() => true}
        display={(expr) => expr}
        onPick={vi.fn()}
        trigger={<Button>Insert value</Button>}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    expect(within(picker).getByText('This flow has no viewer to use here.')).toBeTruthy();
  });

  it('offers only values of the input type', async () => {
    const { picker } = await openWithInputs();
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    const viewer = within(picker).getByRole('combobox', { name: 'Viewer' });
    const options = within(viewer)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual(['Pick a viewer', 'raid.from', 'user']);
  });

  it('opens the input step with Enter', async () => {
    const { onPick, picker } = await openWithInputs();
    await userEvent.type(search(picker), 'balance{Enter}');
    expect(onPick).not.toHaveBeenCalled();
    expect(within(picker).getByRole('combobox', { name: 'Viewer' })).toBeTruthy();
  });

  it('goes back to the list with the search kept and the value highlighted', async () => {
    const { picker } = await openWithInputs();
    await userEvent.type(search(picker), 'bal');
    await userEvent.click(within(picker).getByRole('option', { name: /^balance, / }));
    await userEvent.click(within(picker).getByRole('button', { name: 'Back' }));
    expect(search(picker)).toHaveProperty('value', 'bal');
    expect(document.activeElement).toBe(search(picker));
    expect(highlighted(picker)).toMatch(/^balance, /);
  });

  it('ValuePicker builds input paths with parseExpr', async () => {
    const onPick = vi.fn();
    renderWithPetal(
      <ValuePicker
        groups={[
          { label: 'Steps', nodes: [leaf('steps.Find viewer.viewer', { kind: 'viewer' })] },
          { label: 'Currency', nodes: [balance()] },
        ]}
        type={() => true}
        display={(expr) => expr}
        onPick={onPick}
        trigger={<Button>Insert value</Button>}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    await userEvent.selectOptions(
      within(picker).getByRole('combobox', { name: 'Viewer' }),
      'steps.Find viewer.viewer',
    );
    await userEvent.click(within(picker).getByRole('button', { name: 'Insert' }));
    expect(onPick).toHaveBeenCalledWith(
      'currency.balance viewer=steps.Find viewer.viewer',
      undefined,
    );
  });

  it('back from Format keeps chosen inputs', async () => {
    const { picker } = await openWithInputs('user', true);
    await userEvent.click(within(picker).getByRole('option', { name: 'balance' }));
    await userEvent.selectOptions(
      within(picker).getByRole('combobox', { name: 'Viewer' }),
      'raid.from',
    );
    await userEvent.click(within(picker).getByRole('button', { name: 'Format...' }));
    await userEvent.click(within(picker).getByRole('button', { name: 'Back' }));
    expect(within(picker).getByRole('combobox', { name: 'Viewer' })).toHaveProperty(
      'value',
      'raid.from',
    );
  });

  it('input step shows labels, not raw paths', async () => {
    const onPick = vi.fn();
    renderWithPetal(
      <ValuePicker
        groups={[
          {
            label: 'Shortcuts',
            nodes: [{ ...leaf('user', { kind: 'viewer' }), shortcutFor: 'message.user' }],
          },
          {
            label: 'Trigger: Chat message',
            nodes: [
              {
                ...leaf('message', { kind: 'unsupported', why: '' }),
                children: [leaf('message.user', { kind: 'viewer' })],
              },
            ],
          },
          { label: 'Currency', nodes: [{ ...balance(), label: 'Balance' }] },
        ]}
        type={() => true}
        display={(expr) => expr}
        onPick={onPick}
        trigger={<Button>Insert value</Button>}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('option', { name: 'Balance' }));
    expect(within(picker).getByRole('heading', { name: 'Balance' })).toBeTruthy();
    const viewer = within(picker).getByRole('combobox', { name: 'Viewer' });
    const options = within(viewer)
      .getAllByRole('option')
      .map((option) => option.textContent);
    // The shortcut stands for message.user: one entry, not two.
    expect(options).toEqual(['Pick a viewer', 'user']);
    expect(within(viewer).getByRole('group', { name: 'Shortcuts' })).toBeTruthy();
  });
});
