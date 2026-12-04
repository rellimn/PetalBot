import { Check, ChevronRight, More } from '../icons/icons.generated.ts';
import { DropdownMenu } from 'radix-ui';
import { useId, type ReactElement, type ReactNode } from 'react';
import { IconButton } from './IconButton.tsx';
import { usePhoneWidth } from './Popover.tsx';
import { cx, type IconComponent } from './icon.ts';
import styles from './Menu.module.css';

export interface MenuItem {
  readonly label: string;
  /** Not called for an item with `items` (it opens its submenu). */
  readonly onSelect?: () => void;
  readonly tone?: 'danger';
  readonly disabled?: boolean;
  readonly icon?: IconComponent;
  /** A short line under the label, e.g. why the item is disabled (also read on touch screens). */
  readonly hint?: string;
  /** A submenu (one level). */
  readonly items?: readonly MenuItem[];
  /** A checkable item (menuitemcheckbox); `onSelect` toggles it. */
  readonly checked?: boolean;
  /** Muted text at the row end: the current choice ("Stop the flow") or a type ("yes/no"). */
  readonly note?: string;
}

export interface MenuProps {
  /** Accessible name of the default "..." trigger. */
  readonly label: string;
  readonly items: readonly MenuItem[];
  /** A custom trigger element (must accept a ref, like Button). */
  readonly trigger?: ReactElement;
  /**
   * When it closes and would focus the trigger again; preventDefault when an item opened
   * something that takes the focus (a popover anchored to the trigger).
   */
  readonly onCloseAutoFocus?: (event: Event) => void;
}

function Items({
  items,
  idBase,
  phone,
}: {
  readonly items: readonly MenuItem[];
  readonly idBase: string;
  readonly phone: boolean;
}) {
  // A menu with checkable items keeps every label in one column.
  const checkable = items.some((item) => item.checked !== undefined);
  return items.map((item, index) => {
    const id = `${idBase}-${String(index)}`;
    const Icon = item.icon;
    const content: ReactNode = (
      <>
        {item.checked === undefined && !checkable ? null : (
          <span className={styles.check} aria-hidden>
            {item.checked === true ? <Check size={16} /> : null}
          </span>
        )}
        {Icon ? <Icon size={16} aria-hidden /> : null}
        {item.hint === undefined ? (
          <span className={styles.label}>{item.label}</span>
        ) : (
          <span className={styles.text}>
            <span id={`${id}-label`}>{item.label}</span>
            <span id={id} className={styles.hint}>
              {item.hint}
            </span>
          </span>
        )}
        {item.note === undefined ? null : (
          <span className={styles.note} aria-hidden>
            {item.note}
          </span>
        )}
      </>
    );
    // The hint describes the item; neither it nor the note is part of its name or typeahead.
    const common = {
      className: styles.item,
      'data-tone': item.tone,
      disabled: item.disabled === true,
      textValue: item.label,
      ...(item.hint === undefined
        ? item.note === undefined
          ? {}
          : { 'aria-label': item.label }
        : { 'aria-labelledby': `${id}-label`, 'aria-describedby': id }),
    };
    if (item.items !== undefined && phone) {
      // No room beside the menu on a phone: the submenu's items follow its label, indented.
      return (
        <DropdownMenu.Group key={item.label} aria-labelledby={`${id}-group`}>
          <DropdownMenu.Label id={`${id}-group`} className={styles.groupLabel}>
            {item.label}
          </DropdownMenu.Label>
          <div className={styles.indented}>
            <Items items={item.items} idBase={id} phone={phone} />
          </div>
        </DropdownMenu.Group>
      );
    }
    if (item.items !== undefined) {
      return (
        <DropdownMenu.Sub key={item.label}>
          <DropdownMenu.SubTrigger {...common}>
            {content}
            <ChevronRight size={16} aria-hidden className={styles.chevron} />
          </DropdownMenu.SubTrigger>
          <DropdownMenu.Portal>
            <DropdownMenu.SubContent
              className={cx(styles.content, styles.subContent)}
              sideOffset={4}
            >
              <Items items={item.items} idBase={id} phone={phone} />
            </DropdownMenu.SubContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Sub>
      );
    }
    const onSelect = () => {
      item.onSelect?.();
    };
    return item.checked === undefined ? (
      <DropdownMenu.Item key={item.label} {...common} onSelect={onSelect}>
        {content}
      </DropdownMenu.Item>
    ) : (
      <DropdownMenu.CheckboxItem
        key={item.label}
        {...common}
        checked={item.checked}
        onSelect={onSelect}
      >
        {content}
      </DropdownMenu.CheckboxItem>
    );
  });
}

export function Menu({ label, items, trigger, onCloseAutoFocus }: MenuProps) {
  const idBase = useId();
  const phone = usePhoneWidth();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {trigger ?? <IconButton label={label} icon={More} />}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={styles.content}
          align="end"
          sideOffset={4}
          {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
        >
          <Items items={items} idBase={idBase} phone={phone} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
