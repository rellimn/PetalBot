/**
 * "Adjust...": add to, remove from or set a viewer's balance, with an optional reason. While it
 * is open the balance may move (the viewer earns): it says so, and Set to sends the balance it
 * was made from, so the server refuses instead of overwriting what was earned.
 */
import { useState } from 'react';
import {
  Button,
  EditPopover,
  Field,
  Input,
  NumberInput,
  SegmentedControl,
  toast,
} from '@petalbot/ui-sdk';
import type { Viewer } from '@petalbot/sdk';
import { api } from '../client.ts';
import { MAX_AMOUNT, type Currency } from '../model.ts';
import { amountText, unitOf } from './format.ts';

type Mode = 'add' | 'remove' | 'set';

function amountProblem(amount: number | undefined, mode: Mode): string | undefined {
  if (amount === undefined) return undefined;
  if (Number.isNaN(amount)) return 'Enter a number';
  if (!Number.isInteger(amount)) return 'Use a whole number';
  if (amount < (mode === 'set' ? 0 : 1)) return mode === 'set' ? 'Use 0 or more' : 'Use 1 or more';
  if (amount > MAX_AMOUNT) return 'That is more than a balance can hold';
  return undefined;
}

export function AdjustPopover({
  currency,
  viewer,
  balance,
}: {
  readonly currency: Currency;
  readonly viewer: Viewer;
  /** The live balance. */
  readonly balance: number;
}) {
  const [mode, setMode] = useState<Mode>('add');
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [reason, setReason] = useState('');
  /** The balance the popover works from: at open, or the one taken with "Use". */
  const [base, setBase] = useState(balance);
  const adjust = api.currency.adjust.useMutation();
  const problem = amountProblem(amount, mode);
  const invalid = amount === undefined || problem !== undefined;

  const submit = async (opened: number | undefined): Promise<string | null> => {
    if (amount === undefined) return null;
    const trimmed = reason.trim();
    try {
      const result = await adjust.mutateAsync({
        currency: currency.id,
        viewer,
        mode,
        amount,
        ...(trimmed === '' ? {} : { reason: trimmed }),
        ...(mode === 'set' && opened !== undefined ? { expected: opened } : {}),
      });
      if (!result.ok) {
        // The notice above already shows the new balance; say what to do about it.
        if (result.error.code === 'balance-changed') {
          return 'Check the new balance, then Apply again.';
        }
        return result.message ?? 'The change was refused.';
      }
      if (mode === 'remove') {
        // Remove stops at 0: only then can it have taken less than asked (the live balance).
        const taken = result.balance === 0 ? Math.min(amount, balance) : amount;
        toast({
          title: `Removed ${amountText(taken)} ${unitOf(currency, taken)} from ${viewer.displayName}${taken < amount ? ' (all they had)' : ''}`,
          tone: 'success',
        });
      }
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };

  return (
    <EditPopover<number>
      label={`Adjust ${viewer.displayName}'s ${currency.plural}`}
      trigger={<Button>Adjust...</Button>}
      watch={{
        value: balance,
        show: amountText,
        // A relative change stays right when the balance moves. Set to keeps the typed target:
        // "Keep 8" only says the new balance was seen, so the next Apply may overwrite it.
        onUse:
          mode === 'set' && amount !== undefined
            ? (next) => {
                setBase(next);
              }
            : undefined,
        useLabel: () => `Keep ${amount === undefined ? '' : amountText(amount)}`,
      }}
      onOpen={(opened) => {
        setMode('add');
        setAmount(undefined);
        setReason('');
        setBase(opened ?? balance);
      }}
      invalid={invalid}
      submitLabel="Apply"
      failureTitle="Adjusting failed"
      onSubmit={submit}
    >
      <SegmentedControl
        label="Change"
        options={[
          { value: 'add', label: 'Add' },
          { value: 'remove', label: 'Remove' },
          { value: 'set', label: 'Set to' },
        ]}
        value={mode}
        onChange={(next) => {
          setMode(next);
          // Set to starts from the balance; Add and Remove from an empty box.
          setAmount(next === 'set' ? base : undefined);
        }}
      />
      <Field label="Amount" {...(problem === undefined ? {} : { error: problem })}>
        <NumberInput value={amount} unit={currency.plural} onChange={setAmount} />
      </Field>
      <Field label="Reason">
        <Input
          value={reason}
          maxLength={200}
          placeholder="Optional"
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </Field>
    </EditPopover>
  );
}
