/**
 * Viewers > Currencies: the currencies on the left ("All currencies" first, then by group,
 * archived ones last), the selected one's editor on the right. Every in-page switch goes through
 * the page's leave guard.
 */
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Button,
  EmptyState,
  ListDetail,
  LoadFailed,
  PageActions,
  SelectionList,
  Spinner,
  Tag,
  Toggletip,
  useLeave,
  useUser,
  usePermissionsLoaded,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { Currency } from '../model.ts';
import styles from '../panel.module.css';
import { AllCurrencies } from './AllCurrencies.tsx';
import { CurrencyEditor } from './CurrencyEditor.tsx';
import { currencyGroups } from './CurrencyPicker.tsx';
import { amountText } from './format.ts';
import { NewCurrencyDialog } from './NewCurrencyDialog.tsx';
import { useRights } from './rights.ts';

/** The list item for the settings of all currencies (currency ids are UUIDs). */
const ALL = 'all';

export const groupsOf = (currencies: readonly Currency[]): string[] =>
  [
    ...new Set(currencies.flatMap((currency) => (currency.group === null ? [] : [currency.group]))),
  ].sort();

export function SettingsPage() {
  const currencies = api.currency.currencies.useQuery();
  const settings = api.currency.settings.useQuery();
  const rights = useRights();
  // The note waits for the grants, so it doesn't flash before they arrive.
  const permissionsLoaded = usePermissionsLoaded();
  const owner = useUser().role === 'owner';
  const [selected, setSelected] = useState<string | undefined>(undefined);
  // On narrow widths: whether the detail replaces the list.
  const [showDetail, setShowDetail] = useState(false);
  // "Create a currency" on Balances lands here with ?new=1: the New dialog opens once, and only
  // with create rights (a mod's grants may still be loading).
  const [creating, setCreating] = useState(asksForNew);
  useEffect(() => {
    if (asksForNew()) dropNewParam();
  }, []);
  if (creating && permissionsLoaded && !rights.create) setCreating(false);
  // Bumped when a draft is discarded, so the editor starts over from the stored data.
  const [generation, setGeneration] = useState(0);
  // Bumped after creating or deleting: the focus goes to the shown editor.
  const [focusRequest, setFocusRequest] = useState(0);
  const refocus = () => {
    setFocusRequest((current) => current + 1);
  };
  const guard = useLeave();

  /** Every in-page switch: asks first (Save, Discard) while an editor holds unsaved changes. */
  const switchTo = (go: () => void) => {
    guard.leave((outcome) => {
      if (outcome === 'discarded') setGeneration((current) => current + 1);
      go();
    });
  };

  const header = (
    <PageActions>
      {rights.create ? (
        <Button
          variant="tertiary"
          icon={Plus}
          onClick={() => {
            switchTo(() => {
              setCreating(true);
            });
          }}
        >
          New currency
        </Button>
      ) : null}
    </PageActions>
  );
  const note =
    rights.edit || !permissionsLoaded ? null : (
      <p className={styles.permissionNote}>
        Mods can&apos;t edit currencies.
        <Toggletip label="About editing currencies">
          Only the owner can change this, under <a href="/admin/permissions">Permissions</a>.
        </Toggletip>
      </p>
    );

  if (currencies.data === undefined || settings.data === undefined) {
    const failed = currencies.isError || settings.isError;
    return (
      <div className={styles.page}>
        {header}
        {failed ? (
          <LoadFailed
            what={currencies.isError ? 'currencies' : 'the currency settings'}
            onRetry={() => {
              if (currencies.isError) void currencies.refetch();
              if (settings.isError) void settings.refetch();
            }}
          />
        ) : (
          <Spinner label="Loading currencies" />
        )}
      </div>
    );
  }
  const list = currencies.data;
  const showAll = selected === ALL;
  const chosen = list.find((currency) => currency.id === selected);
  // A currency just created shows once the list has it.
  const waiting =
    selected !== undefined && !showAll && chosen === undefined && currencies.isFetching;
  const current = chosen ?? list[0];
  const groups = groupsOf(list);
  const dialog =
    creating && rights.create ? (
      <NewCurrencyDialog
        groups={groups}
        showModsAdjust={owner || rights.edit}
        onCreated={(id) => {
          setCreating(false);
          setSelected(id);
          setShowDetail(true);
          refocus();
        }}
        onCancel={() => {
          setCreating(false);
        }}
      />
    ) : null;

  if (list.length === 0) {
    return (
      <div className={styles.page}>
        {header}
        {note}
        <EmptyState
          title="No currencies yet"
          action={
            rights.create ? (
              <Button
                variant="tertiary"
                icon={Plus}
                onClick={() => {
                  setCreating(true);
                }}
              >
                New currency
              </Button>
            ) : undefined
          }
        >
          Currencies are points viewers collect, like petals or seeds.
        </EmptyState>
        {dialog}
      </div>
    );
  }

  let detail;
  if (showAll) {
    detail = (
      <AllCurrencies
        key={`all:${String(generation)}`}
        settings={settings.data}
        canEdit={rights.edit}
      />
    );
  } else if (waiting || current === undefined) {
    detail = <Spinner label="Loading the currency" />;
  } else {
    detail = (
      <CurrencyEditor
        key={`${current.id}:${String(generation)}`}
        currency={current}
        groups={groups}
        canEdit={rights.edit}
        showModsAdjust={owner || rights.edit}
        canTransfer={rights.transfer}
        onDeleted={() => {
          setSelected(undefined);
          setShowDetail(false);
          refocus();
        }}
      />
    );
  }

  return (
    <div className={styles.page}>
      {header}
      {note}
      <ListDetail
        showDetail={showDetail}
        focusRequest={focusRequest}
        backLabel="Currencies"
        onBack={() => {
          switchTo(() => {
            setShowDetail(false);
          });
        }}
        list={
          <SelectionList
            label="Currencies"
            filterLabel="Filter currencies"
            groups={[
              { items: [{ id: ALL, label: 'All currencies' }] },
              ...currencyGroups(list, (currency) => ({
                id: currency.id,
                label: currency.name,
                hint: amountText(currency.holders),
                ...(currency.isDefault ? { badge: <Tag>Default</Tag> } : {}),
              })),
            ]}
            selected={showAll ? ALL : current?.id}
            onSelect={(id) => {
              // The item already open: nothing to leave (on phones it opens again).
              if (id === (showAll ? ALL : current?.id)) {
                setShowDetail(true);
                return;
              }
              switchTo(() => {
                setSelected(id);
                setShowDetail(true);
              });
            }}
          />
        }
        detail={detail}
      />
      {dialog}
    </div>
  );
}

/** Whether the URL asks for the New currency dialog (`?new=1`, from "Create a currency"). */
const asksForNew = (): boolean => new URLSearchParams(window.location.search).get('new') === '1';

/** Removes `?new=1`, so Back and reloads don't open the dialog again. */
function dropNewParam(): void {
  const params = new URLSearchParams(window.location.search);
  params.delete('new');
  const rest = params.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${rest === '' ? '' : `?${rest}`}${window.location.hash}`,
  );
}
