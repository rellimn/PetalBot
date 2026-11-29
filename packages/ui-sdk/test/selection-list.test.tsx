import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SelectionList, type SelectionGroup } from '../src/index.ts';

const groups: SelectionGroup[] = [
  {
    label: 'Your commands',
    items: [
      { id: 'a', label: '!discord' },
      { id: 'b', label: '!so', hint: 'flows' },
    ],
  },
  {
    label: 'currency',
    items: [{ id: 'c', label: '!points', status: { tone: 'idle', label: 'Off' } }],
  },
];

function renderList(props: Partial<Parameters<typeof SelectionList>[0]> = {}) {
  return render(
    <SelectionList
      label="Commands"
      filterLabel="Filter commands"
      groups={groups}
      selected="b"
      onSelect={() => undefined}
      {...props}
    />,
  );
}

const filter = () => screen.getByRole('textbox', { name: 'Filter commands' });
const rows = () =>
  within(screen.getByRole('navigation', { name: 'Commands' }))
    .queryAllByRole('button')
    .filter((button) => button.textContent.startsWith('!'))
    .map((button) => within(button).getByText(/^!/).textContent);

describe('SelectionList', () => {
  it('shows groups, rows and the selected row', () => {
    renderList();
    const nav = screen.getByRole('navigation', { name: 'Commands' });
    expect(within(nav).getByRole('heading', { name: 'Your commands' })).toBeTruthy();
    expect(within(nav).getByRole('heading', { name: 'currency' })).toBeTruthy();
    expect(within(nav).getByRole('button', { name: /!so/ }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      within(nav)
        .getByRole('button', { name: /!discord/ })
        .getAttribute('aria-current'),
    ).toBeNull();
    expect(within(nav).getByText('flows')).toBeTruthy();
    expect(within(nav).getByText('Off')).toBeTruthy();
  });

  it('filters by label and keeps a group whose label matches', async () => {
    renderList();
    await userEvent.type(filter(), 'poi');
    expect(rows()).toEqual(['!points']);
    await userEvent.clear(filter());
    await userEvent.type(filter(), 'curr');
    expect(rows()).toEqual(['!points']);
    expect(screen.getByRole('heading', { name: 'currency' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Your commands' })).toBeNull();
  });

  it('treats the filter as plain text', async () => {
    renderList();
    await userEvent.type(filter(), '  (SO ');
    expect(screen.getByText('No matches')).toBeTruthy();
    await userEvent.clear(filter());
    await userEvent.type(filter(), '  SO ');
    expect(rows()).toEqual(['!so']);
  });

  it('says No matches when nothing fits', async () => {
    renderList();
    await userEvent.type(filter(), 'zzz');
    expect(rows()).toEqual([]);
    expect(screen.getByText('No matches')).toBeTruthy();
  });

  it('clears with the clear button and with Escape', async () => {
    renderList();
    expect(screen.queryByRole('button', { name: 'Clear filter' })).toBeNull();
    await userEvent.type(filter(), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(rows()).toEqual(['!discord', '!so', '!points']);
    await userEvent.type(filter(), 'x');
    await userEvent.keyboard('{Escape}');
    expect(rows()).toEqual(['!discord', '!so', '!points']);
    expect(screen.queryByRole('button', { name: 'Clear filter' })).toBeNull();
  });

  it('keeps the selection while the filter hides it', async () => {
    const onSelect = vi.fn();
    renderList({ onSelect });
    await userEvent.type(filter(), 'poi');
    expect(screen.queryByRole('button', { name: /!so/ })).toBeNull();
    await userEvent.clear(filter());
    expect(screen.getByRole('button', { name: /!so/ }).getAttribute('aria-current')).toBe('page');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('selects with onSelect, or renders links through renderLink', async () => {
    const onSelect = vi.fn();
    const { unmount } = renderList({ onSelect });
    await userEvent.click(screen.getByRole('button', { name: /!discord/ }));
    expect(onSelect).toHaveBeenCalledWith('a');
    unmount();
    renderList({ renderLink: (item, props) => <a href={`#${item.id}`} {...props} /> });
    const link = screen.getByRole('link', { name: /!points/ });
    expect(link.getAttribute('href')).toBe('#c');
    expect(link.className).not.toBe('');
  });

  it('hides ok statuses and shows Off as text', () => {
    renderList({
      groups: [
        ...groups,
        {
          label: 'more',
          items: [
            { id: 'd', label: '!lurk', status: { tone: 'ok', label: 'On' } },
            { id: 'e', label: '!raid', status: { tone: 'danger', label: 'Broken' } },
          ],
        },
      ],
    });
    const row = (label: string): HTMLElement => {
      const element = screen.getByText(label).closest<HTMLElement>('a, button');
      expect(element).not.toBeNull();
      return element ?? document.body;
    };
    expect(within(row('!lurk')).queryByText('On')).toBeNull();
    expect(within(row('!lurk')).queryByRole('img')).toBeNull();
    expect(within(row('!points')).getByText('Off')).toBeTruthy();
    expect(within(row('!raid')).getByText('Broken')).toBeTruthy();
    expect(row('!raid').querySelector('.lucide-circle-alert')).not.toBeNull();
  });
});

describe('SelectionList no matches', () => {
  it('selection list announces no matches', async () => {
    renderList();
    await userEvent.type(filter(), 'zzz');
    const empty = screen.getByText('No matches');
    expect(empty.closest('[aria-live="polite"]')).not.toBeNull();
  });
});
