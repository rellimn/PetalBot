import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button, ValueEditPopover } from '../src/index.ts';

const trigger = <Button>Set...</Button>;

describe('ValueEditPopover', () => {
  it('number: Enter saves the typed value through write', async () => {
    const write = vi.fn(() => Promise.resolve(null));
    render(
      <ValueEditPopover type="number" value={5} label="raids" trigger={trigger} write={write} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    const box = screen.getByLabelText('Value');
    await userEvent.clear(box);
    await userEvent.type(box, '12{Enter}');
    expect(write).toHaveBeenCalledWith(12);
    await waitFor(() => {
      expect(screen.queryByLabelText('Value')).toBeNull();
    });
  });

  it('number: empty says Enter a number and does not write', async () => {
    const write = vi.fn(() => Promise.resolve(null));
    render(
      <ValueEditPopover type="number" value={5} label="raids" trigger={trigger} write={write} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    const box = screen.getByLabelText('Value');
    await userEvent.clear(box);
    await userEvent.type(box, '{Enter}');
    expect(screen.getByText('Enter a number')).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  });

  it('yesno: picks yes/no', async () => {
    const write = vi.fn(() => Promise.resolve(null));
    render(
      <ValueEditPopover type="yesno" value={false} label="live" trigger={trigger} write={write} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    await userEvent.click(screen.getByRole('button', { name: 'yes' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(write).toHaveBeenCalledWith(true);
  });

  it('a moved value shows Changed to X meanwhile and Use X takes it', async () => {
    const write = vi.fn(() => Promise.resolve(null));
    const { rerender } = render(
      <ValueEditPopover type="text" value="hi" label="greeting" trigger={trigger} write={write} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    rerender(
      <ValueEditPopover type="text" value="yo" label="greeting" trigger={trigger} write={write} />,
    );
    expect(await screen.findByText(/Changed to yo meanwhile/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Use yo' }));
    expect(screen.getByLabelText<HTMLInputElement>('Value').value).toBe('yo');
  });

  it('a write failure text stays visible and the popover stays open', async () => {
    render(
      <ValueEditPopover
        type="text"
        value="hi"
        label="greeting"
        trigger={trigger}
        write={() => Promise.resolve('Not allowed')}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Set...' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Not allowed')).toBeTruthy();
    expect(screen.getByText('Saving the value failed')).toBeTruthy();
    expect(screen.getByLabelText('Value')).toBeTruthy();
  });
});
