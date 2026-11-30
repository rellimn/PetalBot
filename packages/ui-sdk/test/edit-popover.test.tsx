import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, EditPopover, type EditPopoverWatch } from '../src/index.ts';

function Editor({
  onSubmit,
  value = 5,
  onUse,
  invalid = false,
  onOpen,
}: {
  readonly onSubmit: (opened: number | undefined) => Promise<string | null>;
  readonly value?: number;
  readonly onUse?: (value: number) => void;
  readonly invalid?: boolean;
  readonly onOpen?: (opened: number | undefined) => void;
}) {
  const [draft, setDraft] = useState('');
  const watch: EditPopoverWatch<number> = {
    value,
    show: (x) => String(x),
    ...(onUse === undefined ? {} : { onUse }),
  };
  return (
    <EditPopover
      label="Change hugs"
      trigger={<Button>Edit</Button>}
      watch={watch}
      invalid={invalid}
      failureTitle="Saving failed"
      onOpen={(opened) => {
        setDraft(String(opened));
        onOpen?.(opened);
      }}
      onSubmit={onSubmit}
    >
      <input
        aria-label="Value"
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
      />
    </EditPopover>
  );
}

const deferred = () => {
  let resolve: (value: string | null) => void = () => undefined;
  const promise = new Promise<string | null>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe('EditPopover', () => {
  it('Enter submits once', async () => {
    const pending = deferred();
    const onSubmit = vi.fn(() => pending.promise);
    render(<Editor onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.type(screen.getByLabelText('Value'), '{Enter}{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    pending.resolve(null);
    await waitFor(() => {
      expect(screen.queryByLabelText('Value')).toBeNull();
    });
  });

  it('stays open and shows the failure text', async () => {
    render(<Editor onSubmit={() => Promise.resolve('Nope')} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Nope')).toBeTruthy();
    expect(screen.getByText('Saving failed')).toBeTruthy();
    expect(screen.getByLabelText('Value')).toBeTruthy();
  });

  it("can't be closed while saving", async () => {
    const pending = deferred();
    render(<Editor onSubmit={() => pending.promise} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByLabelText('Value')).toBeTruthy();
    pending.resolve('Failed');
    expect(await screen.findByText('Failed')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByLabelText('Value')).toBeNull();
    });
  });

  it('closes on null', async () => {
    render(<Editor onSubmit={() => Promise.resolve(null)} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByLabelText('Value')).toBeNull();
    });
  });

  it('calls onOpen with the live value on each open', async () => {
    const onOpen = vi.fn();
    const { rerender } = render(
      <Editor onSubmit={() => Promise.resolve(null)} onOpen={onOpen} value={5} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onOpen).toHaveBeenLastCalledWith(5);
    expect(screen.getByLabelText<HTMLInputElement>('Value').value).toBe('5');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    rerender(<Editor onSubmit={() => Promise.resolve(null)} onOpen={onOpen} value={8} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onOpen).toHaveBeenLastCalledWith(8);
  });

  it('shows "Changed to 7 meanwhile" when watch.value moves', async () => {
    const onSubmit = () => Promise.resolve(null);
    const { rerender } = render(<Editor onSubmit={onSubmit} value={5} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByText(/meanwhile/)).toBeNull();
    rerender(<Editor onSubmit={onSubmit} value={7} />);
    expect(screen.getByText(/Changed to 7 meanwhile/)).toBeTruthy();
  });

  it('Use 7 calls onUse and passes 7 as opened to onSubmit', async () => {
    const onUse = vi.fn();
    const onSubmit = vi.fn(() => Promise.resolve(null));
    const { rerender } = render(<Editor onSubmit={onSubmit} onUse={onUse} value={5} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    rerender(<Editor onSubmit={onSubmit} onUse={onUse} value={7} />);
    await userEvent.click(screen.getByRole('button', { name: 'Use 7' }));
    expect(onUse).toHaveBeenCalledWith(7);
    expect(screen.queryByText(/meanwhile/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).toHaveBeenCalledWith(7);
  });

  it('Use clears an earlier failure', async () => {
    const onSubmit = vi.fn(() => Promise.resolve('The balance changed'));
    const { rerender } = render(<Editor onSubmit={onSubmit} onUse={() => undefined} value={5} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    rerender(<Editor onSubmit={onSubmit} onUse={() => undefined} value={7} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The balance changed')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Use 7' }));
    expect(screen.queryByText('The balance changed')).toBeNull();
  });

  it('focuses the first text box, not a button before it', async () => {
    render(
      <EditPopover
        label="Adjust"
        trigger={<Button>Edit</Button>}
        failureTitle="Failed"
        onSubmit={() => Promise.resolve(null)}
      >
        <button type="button">Add</button>
        <input aria-label="Amount" />
      </EditPopover>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Amount' }));
    });
  });

  it('no Use button without onUse', async () => {
    const onSubmit = () => Promise.resolve(null);
    const { rerender } = render(<Editor onSubmit={onSubmit} value={5} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    rerender(<Editor onSubmit={onSubmit} value={7} />);
    expect(screen.getByText(/Changed to 7 meanwhile/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use 7' })).toBeNull();
  });

  it('submit disabled while invalid', async () => {
    const onSubmit = vi.fn(() => Promise.resolve(null));
    render(<Editor onSubmit={onSubmit} invalid />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    await userEvent.type(screen.getByLabelText('Value'), '{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Cancel left of submit, submit last', async () => {
    render(<Editor onSubmit={() => Promise.resolve(null)} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Change hugs' });
    const buttons = [...dialog.querySelectorAll('button')].map((button) => button.textContent);
    expect(buttons.slice(-2)).toEqual(['Cancel', 'Save']);
  });

  it('an outer form is not submitted', async () => {
    const outer = vi.fn((event: { preventDefault: () => void }) => {
      event.preventDefault();
    });
    render(
      <form onSubmit={outer}>
        <Editor onSubmit={() => Promise.resolve(null)} />
      </form>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.type(screen.getByLabelText('Value'), '{Enter}');
    expect(outer).not.toHaveBeenCalled();
  });
});
