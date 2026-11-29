import { Search, X } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { cx } from './icon.ts';
import { IconButton } from './IconButton.tsx';
import { Input } from './Input.tsx';
import { Status } from './Status.tsx';
import styles from './SelectionList.module.css';

export interface SelectionStatus {
  readonly tone: 'ok' | 'idle' | 'warning' | 'danger';
  readonly label: string;
}

export interface SelectionItem {
  readonly id: string;
  readonly label: string;
  /** Extra text the filter matches (not shown). */
  readonly keywords?: string;
  /** Muted text before the status dot, e.g. "flows". */
  readonly hint?: string;
  /** Shown after the label, e.g. an "Active" badge. */
  readonly badge?: ReactNode;
  readonly status?: SelectionStatus;
  /** Greyed out (still selectable). */
  readonly disabled?: boolean;
}

export interface SelectionGroup {
  /** Omit for an ungrouped list. */
  readonly label?: string;
  readonly items: readonly SelectionItem[];
}

export interface SelectionLinkProps {
  readonly className: string;
  readonly 'aria-current': 'page' | undefined;
  readonly 'data-disabled': true | undefined;
  readonly children: ReactNode;
}

export interface SelectionListProps {
  /** Accessible name of the list's navigation landmark. */
  readonly label: string;
  /** Placeholder and accessible name of the filter, e.g. "Filter overlays". */
  readonly filterLabel: string;
  readonly groups: readonly SelectionGroup[];
  readonly selected: string | undefined;
  readonly onSelect?: (id: string) => void;
  /** Renders a row as a link instead of a button (router links). */
  readonly renderLink?: (item: SelectionItem, props: SelectionLinkProps) => ReactElement;
}

const matches = (text: string | undefined, query: string): boolean =>
  text?.toLowerCase().includes(query) === true;

/** Groups and items the filter keeps: a matching group label keeps the whole group. */
function filtered(groups: readonly SelectionGroup[], query: string): SelectionGroup[] {
  if (query === '') return [...groups];
  return groups.flatMap((group) => {
    if (matches(group.label, query)) return [group];
    const items = group.items.filter(
      (item) => matches(item.label, query) || matches(item.keywords, query),
    );
    return items.length === 0 ? [] : [{ ...group, items }];
  });
}

/** The "pick on the left, edit on the right" list: a filter bar, groups and selectable rows. */
export function SelectionList({
  label,
  filterLabel,
  groups,
  selected,
  onSelect,
  renderLink,
}: SelectionListProps) {
  const [filter, setFilter] = useState('');
  const shown = filtered(groups, filter.trim().toLowerCase());
  return (
    <nav aria-label={label} className={styles.list}>
      <div className={styles.filter}>
        <Search size={16} aria-hidden className={styles.filterIcon} />
        <Input
          aria-label={filterLabel}
          placeholder={filterLabel}
          className={styles.filterInput}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setFilter('');
          }}
        />
        {filter === '' ? null : (
          <IconButton
            label="Clear filter"
            icon={X}
            size="sm"
            variant="ghost"
            className={styles.clear}
            onClick={() => {
              setFilter('');
            }}
          />
        )}
      </div>
      <div aria-live="polite" className={styles.live}>
        {shown.length === 0 ? <p className={styles.empty}>No matches</p> : null}
      </div>
      {shown.map((group, index) => (
        <section
          key={group.label ?? `group-${String(index)}`}
          aria-label={group.label}
          className={styles.group}
        >
          {group.label === undefined ? null : <h2 className={styles.groupLabel}>{group.label}</h2>}
          <ul className={styles.items}>
            {group.items.map((item) => {
              const props: SelectionLinkProps = {
                className: cx(styles.item),
                'aria-current': item.id === selected ? 'page' : undefined,
                'data-disabled': item.disabled === true ? true : undefined,
                children: <Row item={item} />,
              };
              return (
                <li key={item.id}>
                  {renderLink ? (
                    renderLink(item, props)
                  ) : (
                    <button
                      type="button"
                      {...props}
                      onClick={() => {
                        onSelect?.(item.id);
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}

function Row({ item }: { readonly item: SelectionItem }) {
  return (
    <>
      <span className={styles.label}>
        <span>{item.label}</span>
        {item.badge}
      </span>
      {item.hint === undefined &&
      (item.status === undefined || item.status.tone === 'ok') ? null : (
        <span className={styles.end}>
          {item.hint === undefined ? null : <span className={styles.hint}>{item.hint}</span>}
          {item.status === undefined ? null : <ItemStatus status={item.status} />}
        </span>
      )}
    </>
  );
}

/** Exceptions only: "ok" shows nothing, "idle" a muted word, warning and danger a `Status`. */
function ItemStatus({ status }: { readonly status: SelectionStatus }) {
  switch (status.tone) {
    case 'ok':
      return null;
    case 'idle':
      return <span className={styles.hint}>{status.label}</span>;
    case 'warning':
    case 'danger':
      return <Status tone={status.tone}>{status.label}</Status>;
  }
}
