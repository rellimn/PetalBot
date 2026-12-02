/**
 * A number box that keeps what was typed: "-" or "1." on the way to a number stay, and text that
 * isn't a number stays too (as NaN, so the form can say "Enter a number" and hold Save back).
 * No stepper arrows; ArrowUp and ArrowDown step by 1.
 */
import { useState } from 'react';
import { Add, Minus } from '../icons/icons.generated.ts';
import { IconButton } from './IconButton.tsx';
import { Input, type InputProps } from './Input.tsx';
import styles from './NumberInput.module.css';

/** Text on the way to a number: nothing yet ("" or "-" or "."), which means no value. */
const UNFINISHED = /^-?\.?$/;

/** The value a text stands for: undefined for nothing, NaN for text that isn't a number. */
export function parseNumber(text: string): number | undefined {
  const trimmed = text.trim();
  if (UNFINISHED.test(trimmed)) return undefined;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

export interface NumberInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type'> {
  /** NaN: what was typed isn't a number. */
  readonly value: number | undefined;
  readonly onChange: (value: number | undefined) => void;
  /** The value an empty box stands for (0 for limits); undefined by default. */
  readonly empty?: number;
  /** Shows this value as an empty box (0 caps show "No cap"). */
  readonly blankWhen?: number;
  /** -1 and +1 buttons beside the box (quick counter changes). */
  readonly steppers?: boolean;
}

export function NumberInput({
  value,
  onChange,
  empty,
  blankWhen,
  steppers = false,
  ...rest
}: NumberInputProps) {
  const format = (current: number | undefined): string => {
    if (current === undefined || Number.isNaN(current)) return '';
    return blankWhen !== undefined && current === blankWhen ? '' : String(current);
  };
  const [text, setText] = useState(() => format(value));
  const valueOf = (typed: string) => parseNumber(typed) ?? empty;
  // The typed text while it still stands for the value; the value itself after a change from
  // outside (Discard, a reset).
  const shown = Object.is(valueOf(text), value) ? text : format(value);
  /** The value one step away, or undefined while the text isn't a number. */
  const stepped = (step: number): number | undefined => {
    const current = valueOf(shown) ?? 0;
    return Number.isNaN(current) ? undefined : current + step;
  };
  const apply = (next: number) => {
    setText(String(next));
    onChange(next);
  };
  const box = (
    <Input
      {...rest}
      inputMode="decimal"
      value={shown}
      onChange={(event) => {
        setText(event.target.value);
        onChange(valueOf(event.target.value));
      }}
      // No stepper arrows (a text box): ArrowUp/ArrowDown step by 1 instead.
      onKeyDown={(event) => {
        rest.onKeyDown?.(event);
        const step = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
        if (step === 0 || event.defaultPrevented) return;
        const next = stepped(step);
        if (next === undefined) return;
        event.preventDefault();
        apply(next);
      }}
    />
  );
  if (!steppers) return box;
  const stepButton = (step: number) => {
    const next = stepped(step);
    return (
      <IconButton
        variant="ghost"
        icon={step < 0 ? Minus : Add}
        label={step < 0 ? 'Subtract 1' : 'Add 1'}
        disabled={rest.disabled === true || next === undefined}
        onClick={() => {
          if (next !== undefined) apply(next);
        }}
      />
    );
  };
  return (
    <span className={styles.steppers}>
      {stepButton(-1)}
      {box}
      {stepButton(1)}
    </span>
  );
}
