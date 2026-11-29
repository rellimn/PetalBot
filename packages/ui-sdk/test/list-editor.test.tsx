import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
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
});
