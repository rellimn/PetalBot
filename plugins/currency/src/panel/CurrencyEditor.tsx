/**
 * One currency as a save scope: its fields, archive / restore / delete, import and export.
 */
import { useState } from 'react';
import { Button, ConfirmDialog, Surface, SurfaceSection, sameValue, toast } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import { CurrencyInput, type Currency } from '../model.ts';
import styles from '../panel.module.css';
import { CurrencyForm, type CurrencyDraft } from './CurrencyForm.tsx';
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
  const [draft, setDraft] = useState(() => draftOf(currency));
  const [deleting, setDeleting] = useState(false);
  const [importing, setImporting] = useState(false);
  const update = api.currency.update.useMutation();
  const archive = api.currency.archive.useMutation();
  const restore = api.currency.restore.useMutation();
  const remove = api.currency.remove.useMutation();
  const dirty = !sameValue(draft, draftOf(currency));
  /** A success toast once the change went through. */
  const done = (title: string) => (result: { readonly ok: boolean }) => {
    if (result.ok) toast({ title, tone: 'success' });
  };
  const parsed = CurrencyInput.safeParse(draft);
  const save = async (): Promise<boolean> => {
    if (!parsed.success) return false;
    try {
      return (await update.mutateAsync({ ...parsed.data, id: currency.id })).ok;
    } catch {
      return false;
    }
  };
  return (
    <>
      <Surface
        title={currency.name}
        actions={
          canEdit ? (
            currency.archived ? (
              <span className={styles.inline}>
                <Button
                  size="sm"
                  loading={restore.isPending}
                  onClick={() => {
                    restore.mutate(
                      { id: currency.id },
                      { onSuccess: done(`Restored ${currency.name}`) },
                    );
                  }}
                >
                  Restore
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDeleting(true);
                  }}
                >
                  Delete...
                </Button>
              </span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={currency.isDefault}
                title={
                  currency.isDefault
                    ? "The default currency can't be archived; make another one the default first."
                    : 'Hide it from chat and pickers; archived currencies can be restored or deleted.'
                }
                loading={archive.isPending}
                onClick={() => {
                  archive.mutate(
                    { id: currency.id },
                    { onSuccess: done(`Archived ${currency.name}`) },
                  );
                }}
              >
                Archive
              </Button>
            )
          ) : undefined
        }
        {...(canEdit
          ? {
              save: {
                dirty,
                saving: update.isPending,
                ...(parsed.success ? {} : { blocked: 'Fix the fields first' }),
                onSave: save,
                onDiscard: () => {
                  setDraft(draftOf(currency));
                },
              },
            }
          : {})}
      >
        <SurfaceSection>
          {currency.archived ? (
            <p className={styles.muted}>
              Archived: hidden from chat, pickers and earning. Balances and history stay.
            </p>
          ) : null}
          <CurrencyForm
            value={draft}
            onChange={setDraft}
            disabled={!canEdit}
            showModsAdjust={showModsAdjust}
            groups={groups}
          />
        </SurfaceSection>
        {canTransfer ? (
          <SurfaceSection title="Import and Export">
            <div className={styles.inline}>
              <Button
                disabled={currency.archived}
                onClick={() => {
                  setImporting(true);
                }}
              >
                Import...
              </Button>
              <a
                className={styles.linkButton}
                href={`/api/p/currency/export/${encodeURIComponent(currency.id)}`}
                download
              >
                Export
              </a>
            </div>
          </SurfaceSection>
        ) : null}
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
        title={`Delete ${currency.name}?`}
        message="Every balance and the whole history of this currency are deleted. This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        requireText={currency.name}
        busy={remove.isPending}
        onConfirm={() => {
          remove.mutate(
            { id: currency.id },
            {
              onSuccess: (result) => {
                done(`Deleted ${currency.name}`)(result);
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
