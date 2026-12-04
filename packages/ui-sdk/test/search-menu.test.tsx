import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, SearchMenu, icons, type SearchMenuGroup } from '../src/index.ts';

const groups: SearchMenuGroup[] = [
  {
    id: 'chat',
    label: 'Chat',
    icon: icons.Chat,
    entries: [
      { id: 'reply', label: 'Reply in chat', description: 'Answers the message' },
      { id: 'send', label: 'Send chat message' },
    ],
  },
  {
    id: 'viewers',
    label: 'Viewers',
    icon: icons.Group,
    entries: [{ id: 'add', label: 'Add to balance', description: 'Gives points' }],
  },
  { id: 'empty', label: 'Empty', entries: [] },
];

async function open(current?: string) {
  const onPick = vi.fn();
  render(
    <SearchMenu
      trigger={<Button>Add step</Button>}
      label="Add step"
      searchLabel="Search steps"
      groups={groups}
      onPick={onPick}
      {...(current === undefined ? {} : { current })}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Add step' }));
  const menu = await screen.findByRole('dialog', { name: 'Add step' });
  return { onPick, menu };
}

const search = (menu: HTMLElement) => within(menu).getByRole('combobox', { name: 'Search steps' });
const names = (menu: HTMLElement) =>
  within(menu)
    .queryAllByRole('option')
    .map((option) => option.getAttribute('aria-label'));

describe('SearchMenu', () => {
  it('picks an entry on click and closes', async () => {
    const { onPick, menu } = await open();
    await userEvent.click(within(menu).getByRole('option', { name: 'Send chat message' }));
    expect(onPick).toHaveBeenCalledWith(groups[0]?.entries[1], groups[0]);
    expect(screen.queryByRole('dialog', { name: 'Add step' })).toBeNull();
  });

  it('opens on the current entry', async () => {
    const { onPick, menu } = await open('add');
    await userEvent.type(search(menu), '{Enter}');
    expect(onPick).toHaveBeenCalledWith(groups[1]?.entries[0], groups[1]);
  });

  it('picks the only match with Enter', async () => {
    const { onPick, menu } = await open();
    await userEvent.type(search(menu), 'balance{Enter}');
    expect(onPick).toHaveBeenCalledWith(groups[1]?.entries[0], groups[1]);
  });

  it('picks the second entry with ArrowDown and Enter', async () => {
    const { onPick } = await open();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onPick).toHaveBeenCalledWith(groups[0]?.entries[1], groups[0]);
  });

  it('keeps the focus in the search box when a row is pressed', async () => {
    const { menu } = await open();
    const row = within(menu).getByRole('option', { name: 'Send chat message' });
    await userEvent.pointer({ keys: '[MouseLeft>]', target: row });
    expect(document.activeElement).toBe(search(menu));
  });

  it('searches descriptions and group labels', async () => {
    const { menu } = await open();
    await userEvent.type(search(menu), 'answers');
    expect(names(menu)).toEqual(['Reply in chat, Chat']);
    await userEvent.clear(search(menu));
    await userEvent.type(search(menu), 'viewers');
    expect(names(menu)).toEqual(['Add to balance, Viewers']);
    await userEvent.clear(search(menu));
    await userEvent.type(search(menu), 'zzz');
    expect(names(menu)).toEqual([]);
  });

  it('leaves out empty groups', async () => {
    const { menu } = await open();
    expect(within(menu).queryByRole('group', { name: 'Empty' })).toBeNull();
    expect(within(menu).getByRole('group', { name: 'Chat' })).toBeTruthy();
  });

  it('clears the search when opened again', async () => {
    const { menu } = await open();
    await userEvent.type(search(menu), 'balance');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Add step' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add step' }));
    const again = await screen.findByRole('dialog', { name: 'Add step' });
    expect(search(again)).toHaveProperty('value', '');
    expect(names(again)).toHaveLength(3);
  });
});

it('opens at an anchor without a trigger', async () => {
  const pick = vi.fn();
  function Harness() {
    const anchor = useRef<HTMLSpanElement>(null);
    return (
      <>
        <span ref={anchor} />
        <SearchMenu
          open
          anchor={anchor}
          label="Add trigger"
          searchLabel="Search triggers"
          groups={[{ id: 'g', label: 'Chat', entries: [{ id: 'raid', label: 'Raid' }] }]}
          onPick={pick}
        />
      </>
    );
  }
  render(<Harness />);
  await userEvent.click(await screen.findByRole('option', { name: 'Raid' }));
  expect(pick).toHaveBeenCalledOnce();
});
