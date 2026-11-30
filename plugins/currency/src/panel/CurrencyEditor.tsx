/**
 * One currency as a save scope: its fields, and in the "..." menu Make default, import and
 * export, archive / restore and delete.
 */
import { useState } from 'react';
import {
  ConfirmDialog,
  Menu,
  Notification,
  Surface,
  SurfaceSection,
  sameValue,
  type MenuItem,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { Currency } from '../model.ts';
import { CurrencyForm, currencyInput, firstProblem, type CurrencyDraft } from './CurrencyForm.tsx';
import { ImportDialog } from './ImportDialog.tsx';

export const draftOf = (currency: Currency): CurrencyDraft => ({
  name: currency.name,
  singular: currency.singular,
  plural: currency.plural,
  group: currency.group,
  gifts: currency.gifts,
  modsAdjust: currency.modsAdjust,
  earning: currency.earning,
});

/** Starts the export download (the server answers with an attachment). */
function download(currency: Currency): void {
  const link = document.createElement('a');
  link.href = `/api/p/currency/export/${encodeURIComponent(currency.id)}`;
  link.download = '';
  link.click();
}

export function CurrencyEditor({
  currency,
  groups,
  canEdit,
  showModsAdjust,
  canTransfer,
  onDeleted,
}: {
  readonly currency: Currency;
  readonly groups: readonly string[];
  readonly canEdit: boolean;
  readonly showModsAdjust: boolean;
  readonly canTransfer: boolean;
  readonly onDeleted: () => void;
}) {
  const { name } = currency;
  const [draft, setDraft] = useState(() => draftOf(currency));
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [deleting, setDeleting] = useState(false);
  const [importing, setImporting] = useState(false);
  const update = api.currency.update.useMutation({ error: 'Saving failed' });
  const makeDefault = api.currency.updateSettings.useMutation({
    success: `${name} is now the default`,
    error: 'Making it the default failed',
  });
  const archive = api.currency.archive.useMutation({
    success: `Archived ${name}`,
    error: 'Archiving failed',
  });
  const restore = api.currency.restore.useMutation({
    success: `Restored ${name}`,
    error: 'Restoring failed',
  });
  const remove = api.currency.remove.useMutation({
    success: `Deleted ${name}`,
    error: 'Deleting failed',
  });
  // Compared as it would be stored (trimmed texts, kept numbers), so Save leaves it clean.
  const dirty = !sameValue(currencyInput(draft, currency.earning) ?? draft, draftOf(currency));
  const blocked = firstProblem(draft) ?? nameError;

  const save = async (): Promise<boolean> => {
    const input = currencyInput(draft, currency.earning);
    if (input === undefined) return false;
    try {
      const result = await update.mutateAsync({ ...input, id: currency.id });
      if (!result.ok && result.error.code === 'currency-name-taken') {
        setNameError(`There is a currency called ${result.error.name} already`);
      }
      return result.ok;
    } catch {
      return false;
    }
  };

  const items: MenuItem[] = [];
  if (canEdit && !currency.archived && !currency.isDefault) {
    items.push({
      label: 'Make default',
      onSelect: () => {
        makeDefault.mutate({ defaultCurrency: currency.id });
      },
    });
  }
  if (canTransfer) {
    items.push(
      {
        label: 'Import...',
        disabled: currency.archived,
        ...(currency.archived ? { hint: 'Restore it to import' } : {}),
        onSelect: () => {
          setImporting(true);
        },
      },
      {
        label: 'Export',
        onSelect: () => {
          download(currency);
        },
      },
    );
  }
  if (canEdit && !currency.archived) {
    items.push({
      label: 'Archive',
      disabled: currency.isDefault,
      ...(currency.isDefault ? { hint: 'Make another currency the default first' } : {}),
      onSelect: () => {
        archive.mutate({ id: currency.id });
      },
    });
  }
  if (canEdit && currency.archived) {
    items.push(
      {
        label: 'Restore',
        onSelect: () => {
          restore.mutate({ id: currency.id });
        },
      },
      {
        label: 'Delete...',
        tone: 'danger',
        onSelect: () => {
          setDeleting(true);
        },
      },
    );
  }

  return (
    <>
      <Surface
        title={name}
        {...(items.length > 0 ? { actions: <Menu label={`${name} actions`} items={items} /> } : {})}
        {...(canEdit
          ? {
              save: {
                dirty,
                saving: update.isPending,
                ...(blocked === undefined ? {} : { blocked }),
                onSave: save,
                onDiscard: () => {
                  setDraft(draftOf(currency));
                  setNameError(undefined);
                },
              },
            }
          : {})}
      >
        {currency.archived ? (
          <SurfaceSection>
            <Notification
              tone="info"
              title="Archived: hidden from chat, pickers and earning. Balances and history stay."
            />
          </SurfaceSection>
        ) : null}
        <CurrencyForm
          value={draft}
          onChange={(next) => {
            if (next.name !== draft.name) setNameError(undefined);
            setDraft(next);
          }}
          disabled={!canEdit}
          showModsAdjust={showModsAdjust}
          groups={groups}
          nameError={nameError}
        />
      </Surface>
      {importing ? (
        <ImportDialog
          currency={currency}
          onClose={() => {
            setImporting(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting}
        title={`Delete ${name}?`}
        message="Every balance and the whole history of this currency are deleted. This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        requireText={name}
        busy={remove.isPending}
        onConfirm={() => {
          remove.mutate(
            { id: currency.id },
            {
              onSuccess: (result) => {
                if (result.ok) onDeleted();
              },
              onSettled: () => {
                setDeleting(false);
              },
            },
          );
        }}
        onCancel={() => {
          setDeleting(false);
        }}
      />
    </>
  );
}
