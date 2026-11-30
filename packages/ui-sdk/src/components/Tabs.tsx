import { Tabs as RadixTabs } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';
import styles from './Tabs.module.css';

export interface TabsProps<T extends string> {
  /** Names the tab list ("Scope"). */
  readonly label: string;
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly tabs: readonly {
    readonly value: T;
    readonly label: string;
    readonly content: ReactNode;
  }[];
}

/**
 * Switches between views of one page's content (arrow keys move between tabs and select them).
 * Only the active panel is mounted. To change a value or a form, use a `SegmentedControl`.
 */
export function Tabs<T extends string>({
  label,
  value,
  onChange,
  tabs,
}: TabsProps<T>): ReactElement {
  return (
    <RadixTabs.Root
      className={styles.root}
      value={value}
      onValueChange={(next) => {
        const tab = tabs.find((candidate) => candidate.value === next);
        if (tab !== undefined && tab.value !== value) onChange(tab.value);
      }}
    >
      <RadixTabs.List className={styles.list} aria-label={label}>
        {tabs.map((tab) => (
          <RadixTabs.Trigger key={tab.value} value={tab.value} className={styles.tab}>
            {tab.label}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {tabs.map((tab) => (
        <RadixTabs.Content key={tab.value} value={tab.value} className={styles.panel}>
          {tab.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}
