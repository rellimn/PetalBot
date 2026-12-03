import type { ReactElement } from 'react';
import type { Catalog } from '@petalbot/flows';
import {
  Button,
  ExpandChevron,
  SearchMenu,
  useFieldControl,
  type SearchMenuGroup,
} from '@petalbot/ui-sdk';
import { GROUP_ICONS, GROUP_LABELS, GROUP_ORDER } from '../shell/navigation.ts';
import styles from './flows.module.css';

/**
 * Triggers by sidebar group (with its icon), sorted by label, then the built-in ones. Entry ids
 * are trigger choices: `event:<id>`, `schedule`, `manual`, `variable`.
 */
export function triggerGroups(catalog: Catalog): SearchMenuGroup[] {
  const groups: SearchMenuGroup[] = GROUP_ORDER.map((id) => ({
    id,
    label: GROUP_LABELS[id],
    icon: GROUP_ICONS[id],
    entries: catalog.triggers
      .filter((trigger) => trigger.group === id)
      .toSorted((a, b) => a.label.localeCompare(b.label))
      .map((trigger) => ({
        id: `event:${trigger.id}`,
        label: trigger.label,
        ...(trigger.description === undefined ? {} : { description: trigger.description }),
      })),
  }));
  return [
    ...groups,
    {
      id: 'built-in',
      label: 'Built-in',
      entries: [
        { id: 'schedule', label: 'On a schedule' },
        { id: 'manual', label: 'Manually' },
        { id: 'variable', label: 'Variable changed' },
      ],
    },
  ];
}

/** The label of a trigger choice, as the menu lists it. */
export function choiceLabel(catalog: Catalog, choice: string): string {
  for (const group of triggerGroups(catalog)) {
    const found = group.entries.find((entry) => entry.id === choice);
    if (found) return found.label;
  }
  return choice;
}

/** The searchable trigger menu, opened from `trigger`; `onPick` gets the choice. */
export function TriggerMenu({
  catalog,
  label,
  trigger,
  onPick,
}: {
  readonly catalog: Catalog;
  /** The menu's accessible name ("Starts when", "Add trigger"). */
  readonly label: string;
  readonly trigger: ReactElement;
  readonly onPick: (choice: string) => void;
}) {
  return (
    <SearchMenu
      trigger={trigger}
      label={label}
      searchLabel="Search triggers"
      groups={triggerGroups(catalog)}
      onPick={(entry) => {
        onPick(entry.id);
      }}
    />
  );
}

/** "Starts when" inside a `Field`: a button with the chosen trigger that opens the menu. */
export function TriggerSelect({
  catalog,
  choice,
  disabled = false,
  onPick,
}: {
  readonly catalog: Catalog;
  readonly choice: string;
  readonly disabled?: boolean;
  readonly onPick: (choice: string) => void;
}) {
  const control = useFieldControl();
  return (
    <TriggerMenu
      catalog={catalog}
      label="Starts when"
      onPick={onPick}
      trigger={
        <Button
          {...control}
          // The field's label alone wouldn't say which trigger is chosen.
          aria-label={`Starts when: ${choiceLabel(catalog, choice)}`}
          className={styles.triggerSelect}
          disabled={disabled}
        >
          <span>{choiceLabel(catalog, choice)}</span>
          <ExpandChevron open />
        </Button>
      }
    />
  );
}
