/**
 * The New currency dialog: the same fields as a currency's editor.
 */
import { useState } from 'react';
import { Button, Dialog } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import { CurrencyInput, Earning } from '../model.ts';
import { CurrencyForm, type CurrencyDraft } from './CurrencyForm.tsx';

export function NewCurrencyDialog({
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
