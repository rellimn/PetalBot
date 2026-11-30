import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { NumberInput, parseNumber } from '../src/components/NumberInput.tsx';

function Controlled(props: {
  readonly initial: number | undefined;
  readonly onChange?: (value: number | undefined) => void;
  readonly blankWhen?: number;
  readonly steppers?: boolean;
}) {
  const [value, setValue] = useState(props.initial);
  return (
    <NumberInput
      aria-label="Amount"
      value={value}
      steppers={props.steppers === true}
      {...(props.blankWhen === undefined ? {} : { blankWhen: props.blankWhen })}
      onChange={(next) => {
        setValue(next);
        props.onChange?.(next);
      }}
    />
  );
}

describe('parseNumber', () => {
  it('reads nothing as undefined, numbers as numbers and other text as NaN', () => {
    expect(parseNumber('')).toBeUndefined();
    expect(parseNumber('-')).toBeUndefined();
    expect(parseNumber('.')).toBeUndefined();
    expect(parseNumber('1.')).toBe(1);
    expect(parseNumber('-.5')).toBe(-0.5);
    expect(parseNumber('1e3')).toBeNaN();
    expect(parseNumber('12a')).toBeNaN();
  });
});

describe('NumberInput', () => {
  it('keeps typed text that is on the way to a number', async () => {
    const onChange = vi.fn();
    render(<Controlled initial={undefined} onChange={onChange} />);
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    await userEvent.type(box, '-');
    expect(box.value).toBe('-');
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("keeps text that isn't a number and reports NaN", async () => {
    const onChange = vi.fn();
    render(<Controlled initial={undefined} onChange={onChange} />);
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    await userEvent.type(box, '12a');
    expect(box.value).toBe('12a');
    expect(onChange).toHaveBeenLastCalledWith(Number.NaN);
  });

  it('shows an outside value change', () => {
    const { rerender } = render(
      <NumberInput aria-label="Amount" value={3} onChange={() => undefined} />,
    );
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    expect(box.value).toBe('3');
    rerender(<NumberInput aria-label="Amount" value={8} onChange={() => undefined} />);
    expect(box.value).toBe('8');
  });

  it('blankWhen shows an empty box', () => {
    render(<Controlled initial={0} blankWhen={0} />);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' }).value).toBe('');
  });

  it('ArrowUp/ArrowDown step by 1', async () => {
    const onChange = vi.fn();
    render(<Controlled initial={5} onChange={onChange} />);
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    box.focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(box.value).toBe('6');
    expect(onChange).toHaveBeenLastCalledWith(6);
    await userEvent.keyboard('{ArrowDown}');
    expect(box.value).toBe('5');
    expect(onChange).toHaveBeenLastCalledWith(5);
  });

  it('arrow keys do nothing on text that is not a number', async () => {
    const onChange = vi.fn();
    render(<Controlled initial={undefined} onChange={onChange} />);
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    await userEvent.type(box, 'x');
    onChange.mockClear();
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    expect(box.value).toBe('x');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('has no type=number', () => {
    render(<NumberInput aria-label="Amount" value={1} onChange={() => undefined} />);
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    expect(box.getAttribute('type')).not.toBe('number');
    expect(box.getAttribute('inputmode')).toBe('decimal');
  });
});

describe('NumberInput steppers', () => {
  it('adds and subtracts 1 with the buttons', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <NumberInput aria-label="Value" value={5} onChange={onChange} steppers />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add 1' }));
    expect(onChange).toHaveBeenLastCalledWith(6);
    rerender(<NumberInput aria-label="Value" value={6} onChange={onChange} steppers />);
    await userEvent.click(screen.getByRole('button', { name: 'Subtract 1' }));
    expect(onChange).toHaveBeenLastCalledWith(5);
  });

  it('starts from 0 on an empty box and waits on text that is not a number', async () => {
    const onChange = vi.fn();
    render(<Controlled initial={undefined} onChange={onChange} steppers />);
    await userEvent.click(screen.getByRole('button', { name: 'Add 1' }));
    expect(onChange).toHaveBeenLastCalledWith(1);
    await userEvent.type(screen.getByRole('textbox', { name: 'Amount' }), 'x');
    expect(screen.getByRole('button', { name: 'Add 1' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Subtract 1' })).toHaveProperty('disabled', true);
  });

  it('has no buttons without steppers', () => {
    render(<NumberInput aria-label="Value" value={5} onChange={() => undefined} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
