import { MoreHorizontal } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useId, type ReactElement } from 'react';
import { IconButton } from './IconButton.tsx';
import type { IconComponent } from './icon.ts';
import styles from './Menu.module.css';

export interface MenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly tone?: 'danger';
  readonly disabled?: boolean;
  readonly icon?: IconComponent;
  /** A short line under the label, e.g. why the item is disabled (also read on touch screens). */
  readonly hint?: string;
}

export interface MenuProps {
  /** Accessible name of the default "..." trigger. */
  readonly label: string;
  readonly items: readonly MenuItem[];
  /** A custom trigger element (must accept a ref, like Button). */
  readonly trigger?: ReactElement;
}

export function Menu({ label, items, trigger }: MenuProps) {
  const hintId = useId();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {trigger ?? <IconButton label={label} icon={MoreHorizontal} />}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={styles.content} align="end" sideOffset={4}>
          {items.map((item, index) => {
            const Icon = item.icon;
            return (
              <DropdownMenu.Item
                key={item.label}
                className={styles.item}
                data-tone={item.tone}
                disabled={item.disabled === true}
                // The hint describes the item; it is not part of its name or its typeahead.
                textValue={item.label}
                {...(item.hint === undefined
                  ? {}
                  : {
                      'aria-labelledby': `${hintId}-${String(index)}-label`,
                      'aria-describedby': `${hintId}-${String(index)}`,
                    })}
                onSelect={() => {
                  item.onSelect();
                }}
              >
                {Icon ? <Icon size={16} aria-hidden /> : null}
                {item.hint === undefined ? (
                  item.label
                ) : (
                  <span className={styles.text}>
                    <span id={`${hintId}-${String(index)}-label`}>{item.label}</span>
                    <span id={`${hintId}-${String(index)}`} className={styles.hint}>
                      {item.hint}
                    </span>
                  </span>
                )}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
