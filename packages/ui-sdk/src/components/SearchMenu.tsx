import { Search } from '../icons/icons.generated.ts';
import { useId, useState, type KeyboardEvent, type ReactElement } from 'react';
import { matchesQuery, moveHighlight } from '../values/search.ts';
import type { IconComponent } from './icon.ts';
import { OutsideField } from './Field.tsx';
import { keepSearchFocus } from './search-focus.ts';
import { Input } from './Input.tsx';
import { Popover, type PopoverAnchor } from './Popover.tsx';
import { keepOpeningHeight } from './keep-height.ts';
import styles from './SearchMenu.module.css';

export interface SearchMenuEntry {
  readonly id: string;
  readonly label: string;
  /** Searched too; not shown. */
  readonly description?: string;
  /** Shown muted at the row's end (a format's result for the value). */
  readonly hint?: string;
}

export interface SearchMenuGroup {
  readonly id: string;
  readonly label: string;
  /** 16 px icon before the heading (sidebar groups). */
  readonly icon?: IconComponent;
  readonly entries: readonly SearchMenuEntry[];
}

export interface SearchMenuProps {
  /** The element that opens it; optional with `anchor` and `open`. */
  readonly trigger?: ReactElement;
  /** Positions the menu at this element when it has no trigger. */
  readonly anchor?: PopoverAnchor;
  /** Controls the menu when given (with `onOpenChange`), e.g. opened from a menu item. */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** The popover's accessible name ("Add step"). */
  readonly label: string;
  /** The search box's accessible name ("Search steps"). */
  readonly searchLabel: string;
  readonly groups: readonly SearchMenuGroup[];
  readonly onPick: (entry: SearchMenuEntry, group: SearchMenuGroup) => void;
  readonly align?: 'start' | 'center' | 'end';
  /** The id of the entry chosen now: the menu opens on it (a select-like picker). */
  readonly current?: string;
  /** When it closes and would focus the trigger again; preventDefault to focus elsewhere. */
  readonly onCloseAutoFocus?: (event: Event) => void;
}

interface Row {
  readonly key: string;
  readonly entry: SearchMenuEntry;
  readonly group: SearchMenuGroup;
}

/**
 * A searchable menu of entries in groups (Add step, the trigger picker). The search box drives it
 * from the keyboard: ArrowUp/ArrowDown move the highlight, Enter picks, Escape closes. While
 * searching, the groups collapse into one list with each entry's group at its end.
 */
export function SearchMenu({
  trigger,
  label,
  searchLabel,
  groups,
  onPick,
  align = 'start',
  current: chosen,
  onCloseAutoFocus,
  anchor,
  open: controlled,
  onOpenChange,
}: SearchMenuProps) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const setOpen = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const [search, setSearch] = useState('');
  const [highlight, setHighlight] = useState<string | undefined>(undefined);
  const baseId = useId();
  const searching = search.trim() !== '';
  const shown = groups
    .map((group) => ({
      group,
      rows: group.entries
        .filter(
          (entry) =>
            !searching || matchesQuery(search, [entry.label, entry.description, group.label]),
        )
        .map((entry): Row => ({ key: `${group.id}\n${entry.id}`, entry, group })),
    }))
    .filter(({ rows }) => rows.length > 0);
  const rows = shown.flatMap(({ rows: inGroup }) => inGroup);
  const keys = rows.map((row) => row.key);
  const current = rows.find((row) => row.key === highlight) ?? rows[0];
  const listId = `${baseId}-list`;
  const optionId = (key: string) => `${baseId}-o${String(keys.indexOf(key))}`;
  const close = () => {
    setOpen(false);
    setSearch('');
    setHighlight(undefined);
  };
  const pick = (row: Row) => {
    close();
    onPick(row.entry, row.group);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = moveHighlight(keys, current?.key, event.key === 'ArrowDown' ? 1 : -1);
      if (next === undefined) return;
      setHighlight(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      // Inside a form: never submit it.
      event.preventDefault();
      if (current) pick(current);
    }
  };
  const option = (row: Row) => (
    <div
      key={row.key}
      role="option"
      id={optionId(row.key)}
      aria-selected={row === current}
      aria-label={searching ? `${row.entry.label}, ${row.group.label}` : row.entry.label}
      className={styles.row}
      data-highlighted={row === current || undefined}
      onMouseDown={keepSearchFocus}
      onClick={() => {
        pick(row);
      }}
      onMouseMove={() => {
        if (row.key !== highlight) setHighlight(row.key);
      }}
    >
      <span className={styles.label}>{row.entry.label}</span>
      {row.entry.hint === undefined ? null : (
        <span className={styles.groupName}>{row.entry.hint}</span>
      )}
      {searching ? <span className={styles.groupName}>{row.group.label}</span> : null}
    </div>
  );
  return (
    <Popover
      {...(trigger === undefined ? {} : { trigger })}
      {...(anchor === undefined ? {} : { anchor })}
      label={label}
      align={align}
      className={styles.popover}
      {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          close();
          return;
        }
        setOpen(true);
        // Start on the chosen entry and bring it into view.
        const at = rows.find((row) => row.entry.id === chosen);
        if (at === undefined) return;
        setHighlight(at.key);
        requestAnimationFrame(() => {
          document.getElementById(optionId(at.key))?.scrollIntoView({ block: 'nearest' });
        });
      }}
    >
      {/* Inside a Field, the search box isn't the field's control. */}
      <OutsideField>
        <div ref={keepOpeningHeight} className={styles.menu}>
          <div className={styles.search}>
            <Search size={16} aria-hidden className={styles.searchIcon} />
            <Input
              role="combobox"
              aria-label={searchLabel}
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              {...(current === undefined ? {} : { 'aria-activedescendant': optionId(current.key) })}
              placeholder="Search"
              className={styles.searchInput}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setHighlight(undefined);
              }}
              onKeyDown={onKeyDown}
            />
          </div>
          <div role="listbox" id={listId} aria-label={label} className={styles.list}>
            {searching
              ? rows.map(option)
              : shown.map(({ group, rows: inGroup }, index) => {
                  const headingId = `${baseId}-g${String(index)}`;
                  const Icon = group.icon;
                  return (
                    <div
                      key={group.id}
                      role="group"
                      aria-labelledby={headingId}
                      className={styles.group}
                    >
                      <div role="presentation" className={styles.heading}>
                        {Icon === undefined ? (
                          <span className={styles.noIcon} aria-hidden />
                        ) : (
                          <span className={styles.icon}>
                            <Icon size={16} aria-hidden />
                          </span>
                        )}
                        <span id={headingId}>{group.label}</span>
                      </div>
                      {inGroup.map(option)}
                    </div>
                  );
                })}
          </div>
          {rows.length === 0 ? <p className={styles.empty}>Nothing matches.</p> : null}
        </div>
      </OutsideField>
    </Popover>
  );
}
