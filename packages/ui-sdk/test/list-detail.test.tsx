import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ListDetail } from '../src/index.ts';

function renderLayout(showDetail: boolean, onBack = vi.fn()) {
  const result = render(
    <ListDetail
      list={<p>The list</p>}
      detail={<h2>The detail</h2>}
      showDetail={showDetail}
      backLabel="Commands"
      onBack={onBack}
    />,
  );
  return { ...result, onBack };
}

describe('ListDetail', () => {
  it('renders list and detail with data-show', () => {
    const { container, rerender } = renderLayout(false);
    const root = container.firstElementChild;
    expect(root?.getAttribute('data-show')).toBe('list');
    expect(screen.getByText('The list')).toBeTruthy();
    expect(screen.getByText('The detail')).toBeTruthy();
    rerender(
      <ListDetail
        list={<p>The list</p>}
        detail={<h2>The detail</h2>}
        showDetail
        backLabel="Commands"
        onBack={vi.fn()}
      />,
    );
    expect(root?.getAttribute('data-show')).toBe('detail');
  });

  it('back link calls onBack', async () => {
    const { onBack } = renderLayout(true);
    await userEvent.click(screen.getByRole('button', { name: 'Commands' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('focuses the detail heading after a focus request, once there is one', () => {
    const props = {
      list: <p>list</p>,
      showDetail: false,
      backLabel: 'Commands',
      onBack: () => undefined,
    };
    const { rerender } = render(<ListDetail {...props} detail={<p>loading</p>} focusRequest={0} />);
    rerender(<ListDetail {...props} detail={<p>loading</p>} focusRequest={1} />);
    expect(document.activeElement).toBe(document.body);
    rerender(<ListDetail {...props} detail={<h2>!hydrate</h2>} focusRequest={1} />);
    expect(document.activeElement?.textContent).toBe('!hydrate');
  });

  it('grow="list" puts the wide column on the list', () => {
    const { container, rerender } = render(
      <ListDetail
        list={<p>l</p>}
        detail={<p>d</p>}
        showDetail={false}
        backLabel="B"
        onBack={vi.fn()}
      />,
    );
    expect(container.firstElementChild?.getAttribute('data-grow')).toBe('detail');
    rerender(
      <ListDetail
        list={<p>l</p>}
        detail={<p>d</p>}
        showDetail={false}
        backLabel="B"
        onBack={vi.fn()}
        grow="list"
      />,
    );
    expect(container.firstElementChild?.getAttribute('data-grow')).toBe('list');
  });

  it('detail null gives the list the whole width and keeps it mounted', () => {
    const { container, rerender } = render(
      <ListDetail
        list={<input aria-label="Kept" />}
        detail={<p>d</p>}
        showDetail={false}
        backLabel="B"
        onBack={vi.fn()}
      />,
    );
    const box = screen.getByRole('textbox', { name: 'Kept' });
    rerender(
      <ListDetail
        list={<input aria-label="Kept" />}
        detail={null}
        showDetail={false}
        backLabel="B"
        onBack={vi.fn()}
      />,
    );
    expect(container.firstElementChild?.getAttribute('data-single')).toBe('true');
    expect(screen.queryByRole('button', { name: 'B' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Kept' })).toBe(box);
  });
});
