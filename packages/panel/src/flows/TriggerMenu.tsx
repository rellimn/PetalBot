import type { ReactElement } from 'react';
import type { Catalog } from '@petalbot/flows';
import {
  SearchMenu,
  SelectButton,
  type PopoverAnchor,
  type SearchMenuGroup,
} from '@petalbot/ui-sdk';
import { GROUP_ICONS, GROUP_LABELS, GROUP_ORDER } from '../shell/navigation.ts';

/**
 * Triggers by sidebar group (with its icon), sorted by label, then the built-in ones. Entry ids
 * are trigger choices: `event:<id>`, `schedule`, `manual`, `variable`. Event choices in `exclude`
 * (the flow has them already) are left out; built-in ones always stay (two schedules or variable
 * triggers can differ).
 */
export function triggerGroups(
  catalog: Catalog,
  exclude: ReadonlySet<string> = new Set(),
): SearchMenuGroup[] {
  const groups: SearchMenuGroup[] = GROUP_ORDER.map((id) => ({
    id,
    label: GROUP_LABELS[id],
    icon: GROUP_ICONS[id],
    entries: catalog.triggers
      .filter((trigger) => trigger.group === id && !exclude.has(`event:${trigger.id}`))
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

/**
 * The searchable trigger menu, opened from `trigger` (or, controlled, at `anchor`: picked from a
 * "..." menu); `onPick` gets the choice. `exclude`: event choices the flow already has.
 */
export function TriggerMenu({
  catalog,
  label,
  trigger,
  current,
  exclude,
  anchor,
  open,
  onOpenChange,
  onPick,
}: {
  readonly catalog: Catalog;
  /** The menu's accessible name ("Starts when", "Add trigger"). */
  readonly label: string;
  readonly trigger?: ReactElement;
  /** The chosen trigger: the menu opens on it. */
  readonly current?: string;
  readonly exclude?: ReadonlySet<string>;
  readonly anchor?: PopoverAnchor;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onPick: (choice: string) => void;
}) {
  return (
    <SearchMenu
      {...(trigger === undefined ? {} : { trigger })}
      {...(anchor === undefined ? {} : { anchor })}
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
      {...(current === undefined ? {} : { current })}
      label={label}
      searchLabel="Search triggers"
      groups={triggerGroups(catalog, exclude)}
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
  return (
    <TriggerMenu
      catalog={catalog}
      label="Starts when"
      current={choice}
      onPick={onPick}
      trigger={
        <SelectButton
          // The field's label alone wouldn't say which trigger is chosen.
          aria-label={`Starts when: ${choiceLabel(catalog, choice)}`}
          disabled={disabled}
        >
          {choiceLabel(catalog, choice)}
        </SelectButton>
      }
    />
  );
}
