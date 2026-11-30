/**
 * Import balances into one currency: the file is read in the browser, uploaded, previewed
 * (names looked up on the platform, with progress), then added or used to replace the balances.
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Notification,
  NumberInput,
  SegmentedControl,
  toast,
  useApi,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import { CurrencyFile, type Currency, type ImportPreview } from '../model.ts';
import styles from '../panel.module.css';
import { amountText } from './format.ts';
import { usePlatforms, useSettled } from './hooks.ts';

type Step =
  | { readonly kind: 'choose'; readonly problem?: string }
  | { readonly kind: 'uploading' }
  | { readonly kind: 'preview'; readonly id: string };

export function ImportDialog({
  currency,
  onClose,
}: {
  readonly currency: Currency;
  readonly onClose: () => void;
}) {
  const http = useApi();
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const read = async (file: File) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      setStep({ kind: 'choose', problem: "This file isn't JSON." });
      return;
    }
    if (!CurrencyFile.safeParse(parsed).success) {
      setStep({
        kind: 'choose',
        problem: 'This is not a currency file (petalbot-currency, version 1).',
      });
      return;
    }
    setStep({ kind: 'uploading' });
    try {
      const answer = (await http.post(`/api/p/currency/import/${currency.id}`, parsed)) as {
        readonly id: string;
      };
      setStep({ kind: 'preview', id: answer.id });
    } catch (error) {
      setStep({
        kind: 'choose',
        problem: error instanceof Error ? error.message : 'The upload failed.',
      });
    }
  };
  // Held here, so the dialog can't close while an import runs (its outcome must be seen).
  const apply = api.currency.importApply.useMutation();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !apply.isPending) onClose();
      }}
      title={`Import into ${currency.name}`}
      footer={
        <>
          <Button variant="ghost" disabled={apply.isPending} onClick={onClose}>
            Cancel
          </Button>
          <span ref={setFooter} className={styles.inline} />
        </>
      }
    >
      <div className={styles.form}>
        <Field label="File" error={step.kind === 'choose' ? step.problem : undefined}>
          <Input
            type="file"
            accept="application/json,.json"
            disabled={step.kind === 'uploading'}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file !== undefined) void read(file);
            }}
          />
        </Field>
        {step.kind === 'uploading' ? <p className={styles.muted}>Uploading...</p> : null}
        {step.kind === 'preview' ? (
          <PreviewStep
            key={step.id}
            id={step.id}
            currency={currency}
            footer={footer}
            apply={apply}
            onDone={onClose}
          />
        ) : null}
      </div>
    </Dialog>
  );
}

function PreviewStep({
  id,
  currency,
  footer,
  apply,
  onDone,
}: {
  readonly apply: ReturnType<typeof api.currency.importApply.useMutation>;
  /** Where the Import button goes: the dialog's footer. */
  readonly footer: HTMLElement | null;
  readonly id: string;
  readonly currency: Currency;
  readonly onDone: () => void;
}) {
  const [skip, setSkip] = useState<number | undefined>(undefined);
  const [mode, setMode] = useState<'add' | 'replace'>('add');
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const platforms = usePlatforms();
  const settledSkip = useSettled(skip === undefined ? '' : String(skip));
  const skipped = Number(settledSkip);
  const skipBelow = settledSkip === '' || !Number.isInteger(skipped) ? 0 : Math.max(0, skipped);
  const skipProblem =
    skip === undefined || (Number.isInteger(skip) && skip >= 0)
      ? undefined
      : 'Enter a whole number';
  const [polling, setPolling] = useState(true);
  const preview = api.currency.importPreview.useQuery(
    { id, ...(skipBelow > 0 ? { skipBelow } : {}) },
    polling ? { refetchInterval: 500 } : {},
  );
  const answer = preview.data;
  const fresh: ImportPreview | undefined = answer?.ok === true ? answer.preview : undefined;
  // While new counts (another "skip below") load, the last ones stay on screen.
  const [last, setLast] = useState<ImportPreview | undefined>(undefined);
  if (fresh !== undefined && fresh !== last) setLast(fresh);
  const state = fresh ?? last;
  // Poll only while names are looked up (state adjusted during render, as React allows).
  const settled = answer !== undefined && (!answer.ok || answer.preview.phase !== 'looking-up');
  if (polling && settled) setPolling(false);
  if (answer !== undefined && !answer.ok) {
    return <Notification tone="danger" title="This preview expired; choose the file again." />;
  }
  if (state === undefined) return <p className={styles.muted}>Reading the file...</p>;
  if (state.phase === 'failed') {
    return (
      <Notification tone="danger" title="Looking up names failed">
        {state.message}
      </Notification>
    );
  }
  if (state.phase === 'looking-up') {
    const where =
      state.platform === undefined
        ? ''
        : ` on ${platforms.get(state.platform)?.label ?? state.platform}`;
    return (
      <Field label={`Looking up names${where}`}>
        <div className={styles.form}>
          <progress className={styles.progress} value={state.done} max={Math.max(state.total, 1)} />
          <span className={styles.muted}>
            {`${amountText(state.done)} of ${amountText(state.total)} names`}
          </span>
        </div>
      </Field>
    );
  }
  const count = state.matched + state.unclaimed;
  const run = () => {
    setFailure(undefined);
    apply.mutate(
      { id, mode, ...(skipBelow > 0 ? { skipBelow } : {}) },
      {
        onSuccess: (result) => {
          if (!result.ok) {
            setFailure(result.message ?? 'The import was refused.');
            return;
          }
          const waiting = Math.min(state.unclaimed, result.imported);
          toast({
            title: `Imported ${amountText(result.imported)} ${result.imported === 1 ? 'balance' : 'balances'}${waiting > 0 ? `, ${amountText(waiting)} unclaimed` : ''}`,
            tone: 'success',
          });
          onDone();
        },
        onError: (error) => {
          setFailure(error.message);
        },
      },
    );
  };
  return (
    <div className={styles.form}>
      <div className={styles.stats}>
        <div className={styles.stat}>
          <strong>{amountText(state.matched)}</strong>matched
        </div>
        <div className={`${styles.stat ?? ''} ${styles.warn ?? ''}`}>
          <strong>{amountText(state.unclaimed)}</strong>unclaimed
        </div>
        <div className={styles.stat}>
          <strong>{amountText(state.skipped)}</strong>skipped
        </div>
        <div className={`${styles.stat ?? ''} ${styles.warn ?? ''}`}>
          <strong>{amountText(state.invalid)}</strong>invalid
        </div>
      </div>
      <div className={styles.narrow}>
        <Field
          label="Skip balances below"
          {...(skipProblem === undefined ? {} : { error: skipProblem })}
        >
          <NumberInput value={skip} placeholder="0" onChange={setSkip} />
        </Field>
      </div>
      {state.invalidLines.length > 0 ? (
        <Field label="Invalid entries">
          <pre className={styles.lines}>{state.invalidLines.join('\n')}</pre>
        </Field>
      ) : null}
      <SegmentedControl
        label="Mode"
        options={[
          { value: 'add', label: 'Add to balances' },
          { value: 'replace', label: 'Replace balances' },
        ]}
        value={mode}
        onChange={setMode}
      />
      {mode === 'replace' ? (
        <Notification
          tone="warning"
          title={`Clears every ${currency.name} balance and unclaimed one first.`}
        />
      ) : null}
      {failure === undefined ? null : (
        <Notification tone="danger" title="Importing failed">
          {failure}
        </Notification>
      )}
      {footer === null
        ? null
        : createPortal(
            <Button
              variant={mode === 'replace' ? 'danger' : 'primary'}
              // Waits for the counts of the "skip below" typed last, so it imports what it shows.
              disabled={
                count === 0 ||
                skipProblem !== undefined ||
                fresh === undefined ||
                settledSkip !== (skip === undefined ? '' : String(skip))
              }
              loading={apply.isPending}
              onClick={() => {
                if (mode === 'replace') setConfirming(true);
                else run();
              }}
            >
              {`Import ${amountText(count)} ${count === 1 ? 'balance' : 'balances'}`}
            </Button>,
            footer,
          )}
      <ConfirmDialog
        open={confirming}
        title={`Replace every ${currency.name} balance?`}
        message={`Every balance and unclaimed balance of ${currency.name} is replaced by the file's.`}
        confirmLabel="Replace"
        tone="danger"
        requireText={currency.name}
        onConfirm={() => {
          setConfirming(false);
          run();
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      />
    </div>
  );
}
