/**
 * A number box that keeps what was typed: "-" or "1." on the way to a number stay, and text that
 * isn't a number stays too (as NaN, so the form can say "Enter a number" and hold Save back).
 * No stepper arrows; ArrowUp and ArrowDown step by 1.
 */
import { useState } from 'react';
import { Input, type InputProps } from '@petalbot/ui-sdk';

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
}

export function NumberInput({ value, onChange, empty, blankWhen, ...rest }: NumberInputProps) {
  const format = (current: number | undefined): string => {
    if (current === undefined || Number.isNaN(current)) return '';
    return blankWhen !== undefined && current === blankWhen ? '' : String(current);
  };
  const [text, setText] = useState(() => format(value));
  const valueOf = (typed: string) => parseNumber(typed) ?? empty;
  // The typed text while it still stands for the value; the value itself after a change from
  // outside (Discard, a reset).
  const shown = Object.is(valueOf(text), value) ? text : format(value);
  return (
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
        const current = valueOf(shown) ?? 0;
        if (Number.isNaN(current)) return;
        event.preventDefault();
        const next = current + step;
        setText(String(next));
        onChange(next);
      }}
    />
  );
}
