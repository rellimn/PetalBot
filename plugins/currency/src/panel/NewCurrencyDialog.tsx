/**
 * The New currency dialog: the same fields as a currency's editor. Name is focused, Enter
 * creates (once), problems show by their field and the dialog stays open until the currency
 * exists.
 */
import { useId, useRef, useState } from 'react';
import { Button, Dialog, Notification, toast } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import { Earning } from '../model.ts';
import styles from '../panel.module.css';
import { CurrencyForm, currencyInput, type CurrencyDraft } from './CurrencyForm.tsx';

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
  const formId = useId();
  const [draft, setDraft] = useState<CurrencyDraft>(() => ({
    name: '',
    singular: '',
    plural: '',
    group: null,
    gifts: true,
    modsAdjust: false,
    earning: Earning.parse({}),
  }));
  // Empty names say so only after a first try.
  const [tried, setTried] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // Set synchronously, so a second Enter before the next render sends nothing.
  const sending = useRef(false);
  const create = api.currency.create.useMutation({
    onSuccess: (result) => {
      if (result.ok) {
        toast({ title: `Created ${draft.name.trim()}`, tone: 'success' });
        onCreated(result.id);
        return;
      }
      if (result.error.code === 'currency-name-taken') {
        setNameError(`There is a currency called ${result.error.name} already`);
      } else {
        setFailure(result.message ?? "The owner hasn't allowed mods to create currencies");
      }
    },
    onError: (error) => {
      setFailure(error.message);
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const submit = () => {
    if (sending.current) return;
    setTried(true);
    setFailure(undefined);
    const input = currencyInput(draft);
    if (input === undefined || nameError !== undefined) return;
    sending.current = true;
    create.mutate(input);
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
          <Button variant="primary" type="submit" form={formId} loading={create.isPending}>
            Create
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onKeyDown={(event) => {
          // Enter in a text box creates (the Create button sits in the footer). Not in the Group
          // box, where Enter picks a suggestion, and not on checkboxes.
          const target = event.target;
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          if (!(target instanceof HTMLInputElement) || target.type !== 'text' || target.list)
            return;
          event.preventDefault();
          submit();
        }}
      >
        <CurrencyForm
          value={draft}
          onChange={(next) => {
            if (next.name !== draft.name) setNameError(undefined);
            setDraft(next);
          }}
          disabled={false}
          showModsAdjust={showModsAdjust}
          groups={groups}
          nameError={nameError}
          showEmpty={tried}
          autoFocus
        />
        {failure === undefined ? null : (
          <Notification tone="danger" title="Creating the currency failed">
            {failure}
          </Notification>
        )}
      </form>
    </Dialog>
  );
}
