import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from '../src/components/SegmentedControl.tsx';

const options = [
  { value: 'text', label: 'Text' },
  { value: 'flows', label: 'Handled by flows' },
] as const;

describe('SegmentedControl', () => {
  it('marks the chosen option pressed and reports changes', async () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl label="Response" options={options} value="text" onChange={onChange} />,
    );
    const group = screen.getByRole('group', { name: 'Response' });
    expect(group).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Text' }).getAttribute('aria-pressed')).toBe('true');
    expect(
      screen.getByRole('button', { name: 'Handled by flows' }).getAttribute('aria-pressed'),
    ).toBe('false');
    await userEvent.click(screen.getByRole('button', { name: 'Handled by flows' }));
    expect(onChange).toHaveBeenCalledWith('flows');
  });

  it("disabled options can't be chosen", async () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="Response"
        options={options}
        value="text"
        onChange={onChange}
        disabled
      />,
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Handled by flows' });
    expect(button.disabled).toBe(true);
    await userEvent.click(button);
    expect(onChange).not.toHaveBeenCalled();
  });
});
