import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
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

  function Words() {
    const [values, setValues] = useState<readonly string[]>([]);
    return (
      <>
        <Field label="Words">
          <TagInput values={values} onChange={setValues} words />
        </Field>
        <output>{values.join('|')}</output>
      </>
    );
  }

  const pasteInto = (input: HTMLInputElement, text: string, start: number, end: number): void => {
    input.setSelectionRange(start, end);
    fireEvent.paste(input, { clipboardData: { getData: () => text } });
  };

  it('a paste replaces the selected part of the draft', async () => {
    render(<Words />);
    const input = screen.getByLabelText<HTMLInputElement>('Words');
    await userEvent.type(input, 'abcd');
    pasteInto(input, 'x y', 2, 4);
    expect(current()).toBe('abx|y');
  });

  it('a paste without a selection goes in at the caret', async () => {
    render(<Words />);
    const input = screen.getByLabelText<HTMLInputElement>('Words');
    await userEvent.type(input, 'ab');
    pasteInto(input, ' c', 2, 2);
    expect(current()).toBe('ab|c');
  });

  it('a paste over the whole draft replaces it', async () => {
    render(<Words />);
    const input = screen.getByLabelText<HTMLInputElement>('Words');
    await userEvent.type(input, 'abcd');
    pasteInto(input, 'x y', 0, 4);
    expect(current()).toBe('x|y');
  });
});

describe('TagInput with saved data', () => {
  it('removes only the chosen chip when saved values repeat, and keeps focus in the field', async () => {
    const onChange = vi.fn();
    render(
      <TagInput values={['so', 'so', 'lurk']} onChange={onChange} prefix="!" placeholder="Alias" />,
    );
    const [first] = screen.getAllByRole('button', { name: 'Remove !so' });
    await userEvent.click(first ?? document.body);
    expect(onChange).toHaveBeenLastCalledWith(['so', 'lurk']);
    expect(document.activeElement).toBe(screen.getByPlaceholderText('Alias'));
  });
});

describe('disabled TagInput', () => {
  it('tag input: disabled shows values without remove buttons or an input', () => {
    render(
      <Field label="Aliases">
        <TagInput values={['a', 'b']} onChange={vi.fn()} prefix="!" disabled />
      </Field>,
    );
    expect(screen.getByText('!a')).toBeTruthy();
    expect(screen.getByText('!b')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('words: a space ends a value too', async () => {
    function Words() {
      const [values, setValues] = useState<readonly string[]>([]);
      return (
        <>
          <TagInput values={values} onChange={setValues} words aria-label="Choice words" />
          <output>{values.join('|')}</output>
        </>
      );
    }
    render(<Words />);
    await userEvent.type(screen.getByLabelText('Choice words'), 'red green,blue ');
    expect(current()).toBe('red|green|blue');
  });

  it('takes its own name and problem outside a Field', () => {
    render(
      <>
        <TagInput
          values={[]}
          onChange={() => undefined}
          aria-label="Argument 1 words"
          aria-invalid
          aria-describedby="words-problem"
        />
        <p id="words-problem">Enter at least one word</p>
      </>,
    );
    const input = screen.getByLabelText('Argument 1 words');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('words-problem');
  });
});
