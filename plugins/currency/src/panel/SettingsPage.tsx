/**
 * Viewers > Currencies: the currencies on the left (by group, archived ones last), the selected
 * one's settings on the right, and what holds for all currencies below it.
 */
import { useState } from 'react';
import {
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageActions,
  Select,
  SelectionList,
  Spinner,
  Textarea,
  toast,
  useUser,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import { CurrencyInput, Earning, type Currency, type CurrencySettings } from '../model.ts';
import styles from '../panel.module.css';
import { CurrencyForm, type CurrencyDraft } from './CurrencyForm.tsx';
import { currencyGroups } from './CurrencyPicker.tsx';
import { amountText } from './format.ts';
import { ImportDialog } from './ImportDialog.tsx';
import { useRights } from './rights.ts';

/** The list item for the settings of all currencies (currency ids are UUIDs). */
const ALL = 'all';

const draftOf = (currency: Currency): CurrencyDraft => ({
  name: currency.name,
  singular: currency.singular,
  plural: currency.plural,
  group: currency.group,
  gifts: currency.gifts,
  modsAdjust: currency.modsAdjust,
  earning: currency.earning,
});

const sameDraft = (a: CurrencyDraft, b: CurrencyDraft): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const groupsOf = (currencies: readonly Currency[]): string[] =>
  [
    ...new Set(currencies.flatMap((currency) => (currency.group === null ? [] : [currency.group]))),
  ].sort();

export function SettingsPage() {
  const currencies = api.currency.currencies.useQuery();
  const settings = api.currency.settings.useQuery();
  const rights = useRights();
  const owner = useUser().role === 'owner';
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | undefined>(undefined);
  const leave = (go: () => void) => {
    if (dirty) setLeaving(() => go);
    else go();
  };
  if (currencies.data === undefined || settings.data === undefined) {
    return <Spinner label="Loading currencies" />;
  }
  const list = currencies.data;
  const showAll = selected === ALL;
  const chosen = list.find((currency) => currency.id === selected);
  // A currency just created shows once the list has it.
  const waiting =
    selected !== undefined && !showAll && chosen === undefined && currencies.isFetching;
  const current = chosen ?? list[0];
  return (
    <div className={styles.page}>
      <PageActions>
        {rights.create ? (
          <Button
            variant="primary"
            onClick={() => {
              setCreating(true);
            }}
          >
            + New currency
          </Button>
        ) : null}
      </PageActions>
      {rights.edit ? null : (
        <p className={styles.muted}>
          Mods can&apos;t edit and delete currencies (Admin &gt; Permissions).
        </p>
      )}
      {list.length === 0 ? (
        <EmptyState title="No currencies yet">
          Create one with &quot;+ New currency&quot;.
        </EmptyState>
      ) : (
        <div className={styles.settingsLayout}>
          <SelectionList
            label="Currencies"
            filterLabel="Filter currencies"
            groups={[
              { items: [{ id: ALL, label: 'All currencies' }] },
              ...currencyGroups(list, (currency) => ({
                id: currency.id,
                label: currency.name,
                hint: amountText(currency.holders),
              })),
            ]}
            selected={showAll ? ALL : current?.id}
            onSelect={(id) => {
              leave(() => {
                setSelected(id);
              });
            }}
          />
          <div className={styles.detail}>
            {showAll ? (
              <PageSettings
                key={JSON.stringify(settings.data)}
                settings={settings.data}
                currencies={list}
                canEdit={rights.edit}
                onDirty={setDirty}
              />
            ) : waiting || current === undefined ? (
              <Spinner label="Loading the currency" />
            ) : (
              <CurrencyEditor
                key={current.id}
                currency={current}
                groups={groupsOf(list)}
                canEdit={rights.edit}
                showModsAdjust={owner || rights.edit}
                canTransfer={rights.transfer}
                onDirty={setDirty}
              />
            )}
          </div>
        </div>
      )}
      {creating ? (
        <NewCurrencyDialog
          groups={groupsOf(list)}
          showModsAdjust={owner || rights.edit}
          onCreated={(id) => {
            setCreating(false);
            setDirty(false);
            setSelected(id);
          }}
          onCancel={() => {
            setCreating(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={leaving !== undefined}
        title="Discard changes?"
        message="Your changes aren't saved."
        confirmLabel="Discard"
        tone="danger"
        onConfirm={() => {
          const go = leaving;
          setLeaving(undefined);
          setDirty(false);
          go?.();
        }}
        onCancel={() => {
          setLeaving(undefined);
        }}
      />
    </div>
  );
}

function CurrencyEditor({
  currency,
  groups,
  canEdit,
  showModsAdjust,
  canTransfer,
  onDirty,
}: {
  readonly currency: Currency;
  readonly groups: readonly string[];
  readonly canEdit: boolean;
  readonly showModsAdjust: boolean;
  readonly canTransfer: boolean;
  readonly onDirty: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(currency));
  const [deleting, setDeleting] = useState(false);
  const [importing, setImporting] = useState(false);
  const update = api.currency.update.useMutation();
  const archive = api.currency.archive.useMutation();
  const restore = api.currency.restore.useMutation();
  const remove = api.currency.remove.useMutation();
  const changed = !sameDraft(draft, draftOf(currency));
  /** A success toast once the change went through. */
  const done = (title: string) => (result: { readonly ok: boolean }) => {
    if (result.ok) toast({ title, tone: 'success' });
  };
  const parsed = CurrencyInput.safeParse(draft);
  const change = (next: CurrencyDraft) => {
    setDraft(next);
    onDirty(!sameDraft(next, draftOf(currency)));
  };
  const save = () => {
    if (!parsed.success) return;
    update.mutate(
      { ...parsed.data, id: currency.id },
      {
        onSuccess: (result) => {
          if (result.ok) onDirty(false);
        },
      },
    );
  };
  return (
    <>
      <Card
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
      >
        <div className={styles.form}>
          {currency.archived ? (
            <p className={styles.muted}>
              Archived: hidden from chat, pickers and earning. Balances and history stay.
            </p>
          ) : null}
          <CurrencyForm
            value={draft}
            onChange={change}
            disabled={!canEdit}
            showModsAdjust={showModsAdjust}
            groups={groups}
          />
          {canEdit ? (
            <div className={styles.inline}>
              <span className={styles.grow} />
              <Button
                variant="ghost"
                disabled={!changed}
                onClick={() => {
                  change(draftOf(currency));
                }}
              >
                Discard
              </Button>
              <Button
                variant="primary"
                disabled={!changed || !parsed.success}
                loading={update.isPending}
                onClick={save}
              >
                Save
              </Button>
            </div>
          ) : null}
        </div>
      </Card>
      {canTransfer ? (
        <Card title="Import and export">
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
        </Card>
      ) : null}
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
              onSuccess: done(`Deleted ${currency.name}`),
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

function PageSettings({
  settings,
  currencies,
  canEdit,
  onDirty,
}: {
  readonly settings: CurrencySettings;
  readonly currencies: readonly Currency[];
  readonly canEdit: boolean;
  readonly onDirty: (dirty: boolean) => void;
}) {
  const usable = currencies.filter((currency) => !currency.archived);
  const initial = {
    defaultCurrency: settings.defaultCurrency ?? usable[0]?.id ?? '',
    days: String(settings.retentionDays),
    ignore: settings.ignoreNames.join('\n'),
  };
  const [defaultCurrency, setDefaultValue] = useState(initial.defaultCurrency);
  const [days, setDaysValue] = useState(initial.days);
  const [ignore, setIgnoreValue] = useState(initial.ignore);
  /** Changes a field and tells the page whether anything differs from the stored settings. */
  const changed = (next: { defaultCurrency?: string; days?: string; ignore?: string }) => {
    const all = { defaultCurrency, days, ignore, ...next };
    onDirty(
      all.defaultCurrency !== initial.defaultCurrency ||
        all.days !== initial.days ||
        all.ignore !== initial.ignore,
    );
  };
  const setDefault = (value: string) => {
    setDefaultValue(value);
    changed({ defaultCurrency: value });
  };
  const setDays = (value: string) => {
    setDaysValue(value);
    changed({ days: value });
  };
  const setIgnore = (value: string) => {
    setIgnoreValue(value);
    changed({ ignore: value });
  };
  const save = api.currency.updateSettings.useMutation();
  const retentionDays = Math.trunc(Number(days));
  const validDays = days !== '' && retentionDays >= 7 && retentionDays <= 3650;
  const ignoreNames = ignore
    .split(/[\n,]+/)
    .map((name) => name.trim().replace(/^@/, '').toLowerCase())
    .filter((name) => name !== '');
  return (
    <Card title="All currencies">
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!validDays) return;
          save.mutate(
            {
              ...(defaultCurrency === '' ? {} : { defaultCurrency }),
              retentionDays,
              ignoreNames: [...new Set(ignoreNames)],
            },
            {
              onSuccess: (result) => {
                if (result.ok) onDirty(false);
              },
            },
          );
        }}
      >
        <div className={styles.grid}>
          <Field label="Default currency" help="Chat commands without a currency use it">
            <Select
              value={defaultCurrency}
              disabled={!canEdit || usable.length === 0}
              onChange={(event) => {
                setDefault(event.target.value);
              }}
              options={usable.map((currency) => ({ value: currency.id, label: currency.name }))}
            />
          </Field>
          <Field
            label="Keep history (days)"
            help="Changes people made and imports are always kept"
            error={validDays ? undefined : '7 to 3650 days'}
          >
            <Input
              type="number"
              min={7}
              max={3650}
              value={days}
              disabled={!canEdit}
              onChange={(event) => {
                setDays(event.target.value);
              }}
            />
          </Field>
        </div>
        <Field label="Never earn while watching" help="One login per line (other bots)">
          <Textarea
            rows={4}
            value={ignore}
            disabled={!canEdit}
            onChange={(event) => {
              setIgnore(event.target.value);
            }}
          />
        </Field>
        {canEdit ? (
          <div className={styles.inline}>
            <span className={styles.grow} />
            <Button type="submit" variant="primary" disabled={!validDays} loading={save.isPending}>
              Save settings
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  );
}

function NewCurrencyDialog({
  groups,
  showModsAdjust,
  onCreated,
  onCancel,
}: {
  readonly groups: readonly string[];
  readonly showModsAdjust: boolean;
  readonly onCreated: (id: string) => void;
  readonly onCancel: () => void;
}) {
  const [draft, setDraft] = useState<CurrencyDraft>(() => ({
    name: '',
    singular: '',
    plural: '',
    group: null,
    gifts: true,
    modsAdjust: false,
    earning: Earning.parse({}),
  }));
  const create = api.currency.create.useMutation();
  const parsed = CurrencyInput.safeParse(draft);
  const confirm = () => {
    if (!parsed.success) return;
    create.mutate(parsed.data, {
      onSuccess: (result) => {
        if (result.ok) onCreated(result.id);
      },
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="New currency"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!parsed.success}
            loading={create.isPending}
            onClick={confirm}
          >
            Create
          </Button>
        </>
      }
    >
      <CurrencyForm
        value={draft}
        onChange={setDraft}
        disabled={false}
        showModsAdjust={showModsAdjust}
        groups={groups}
      />
    </Dialog>
  );
}
