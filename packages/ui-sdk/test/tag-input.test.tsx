import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Field } from '../src/components/Field.tsx';
import { TagInput } from '../src/components/TagInput.tsx';

function Aliases({ initial = [] }: { readonly initial?: readonly string[] }) {
  const [values, setValues] = useState<readonly string[]>(initial);
  return (
    <>
      <Field label="Aliases">
        <TagInput values={values} onChange={setValues} prefix="!" placeholder="Add alias" />
      </Field>
      <output>{values.join('|')}</output>
    </>
  );
}

const current = (): string | null => document.querySelector('output')?.textContent ?? null;

describe('tag input', () => {
  it('adds on Enter and comma, removes with its button and Backspace', async () => {
    render(<Aliases />);
    const input = screen.getByLabelText('Aliases');
    await userEvent.type(input, '!lurk{Enter}so,');
    expect(current()).toBe('lurk|so');
    expect(screen.getByText('!lurk')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove !lurk' }));
    expect(current()).toBe('so');
    await userEvent.type(input, '{Backspace}');
    expect(current()).toBe('');
  });

  it('adds on blur', async () => {
    render(<Aliases />);
    await userEvent.type(screen.getByLabelText('Aliases'), 'hug');
    await userEvent.tab();
    expect(current()).toBe('hug');
  });

  it('adds every part of a paste', () => {
    render(<Aliases initial={['so']} />);
    const input = screen.getByLabelText('Aliases');
    fireEvent.paste(input, { clipboardData: { getData: () => ' !lurk ,LURK,, so ' } });
    expect(current()).toBe('so|lurk');
  });
});
