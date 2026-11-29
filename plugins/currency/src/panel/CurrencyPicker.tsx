/**
 * The page's currency: a button showing the chosen one, opening a filterable list grouped by
 * the currencies' groups (archived ones left out).
 */
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Button, Popover, SelectionList, type SelectionGroup } from '@petalbot/ui-sdk';
import type { Currency } from '../model.ts';
import styles from '../panel.module.css';

/** Currencies by group (ungrouped ones under "Currencies"), in the list's order. */
export function currencyGroups(
  currencies: readonly Currency[],
  item: (currency: Currency) => SelectionGroup['items'][number],
): SelectionGroup[] {
  const groups = new Map<string, Currency[]>();
  for (const currency of currencies) {
    const label = currency.archived ? 'Archived' : (currency.group ?? 'Currencies');
    groups.set(label, [...(groups.get(label) ?? []), currency]);
  }
  return [...groups].map(([label, members]) => ({ label, items: members.map(item) }));
}

export function CurrencyPicker({
  currencies,
  selected,
  onSelect,
}: {
  readonly currencies: readonly Currency[];
  readonly selected: Currency;
  readonly onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      label="Currencies"
      align="end"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button aria-label={`Currency: ${selected.name}`}>
          {selected.name} <ChevronDown size={16} aria-hidden />
        </Button>
      }
    >
      <div className={styles.picker}>
        <SelectionList
          label="Currencies"
          filterLabel="Filter currencies"
          groups={currencyGroups(
            currencies.filter((currency) => !currency.archived),
            (currency) => ({ id: currency.id, label: currency.name }),
          )}
          selected={selected.id}
          onSelect={(id) => {
            setOpen(false);
            onSelect(id);
          }}
        />
      </div>
    </Popover>
  );
}
