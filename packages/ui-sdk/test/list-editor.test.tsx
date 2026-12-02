import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Field } from '../src/components/Field.tsx';
import { ListEditor } from '../src/components/ListEditor.tsx';

function Replies({ initial = [] }: { readonly initial?: readonly string[] }) {
  const [values, setValues] = useState<readonly string[]>(initial);
  return (
    <>
      <Field label="Replies">
        <ListEditor values={values} onChange={setValues} placeholder="New reply" />
      </Field>
      <output>{values.join('|')}</output>
    </>
  );
}

const current = (): string | null => document.querySelector('output')?.textContent ?? null;

describe('list editor', () => {
  it('adds on Enter and with Add, removes a row', async () => {
    render(<Replies />);
    const input = screen.getByLabelText('Replies');
    await userEvent.type(input, 'Hello there{Enter}');
    expect(current()).toBe('Hello there');
    expect(screen.getByRole('listitem').textContent).toBe('Hello there');
    await userEvent.type(input, 'Welcome back');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(current()).toBe('Hello there|Welcome back');
    expect((input as HTMLInputElement).value).toBe('');
    await userEvent.click(screen.getByRole('button', { name: 'Remove Hello there' }));
    expect(current()).toBe('Welcome back');
  });

  it('adds every line of a paste', () => {
    render(<Replies initial={['one']} />);
    fireEvent.paste(screen.getByLabelText('Replies'), {
      clipboardData: { getData: () => 'two, too\n\nONE\nthree' },
    });
    expect(current()).toBe('one|two, too|three');
  });

  it('a paste over the selected draft replaces it', async () => {
    render(<Replies />);
    const input = screen.getByLabelText<HTMLInputElement>('Replies');
    await userEvent.type(input, 'one');
    input.setSelectionRange(0, 3);
    fireEvent.paste(input, { clipboardData: { getData: () => 'two\nthree' } });
    expect(current()).toBe('two|three');
  });
});

describe('ListEditor with saved data', () => {
  it('removes only the chosen row when saved values repeat, and keeps focus in the editor', async () => {
    const onChange = vi.fn();
    render(<ListEditor values={['hi', 'hi', 'bye']} onChange={onChange} placeholder="Reply" />);
    const [first] = screen.getAllByRole('button', { name: 'Remove hi' });
    await userEvent.click(first ?? document.body);
    expect(onChange).toHaveBeenLastCalledWith(['hi', 'bye']);
    expect(document.activeElement).toBe(screen.getByPlaceholderText('Reply'));
  });
});

describe('disabled ListEditor', () => {
  it('list editor: disabled shows values without remove buttons or an input', () => {
    render(
      <Field label="Replies">
        <ListEditor values={['Hello', 'Bye']} onChange={vi.fn()} disabled />
      </Field>,
    );
    expect(screen.getByText('Hello')).toBeTruthy();
    expect(screen.getByText('Bye')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
