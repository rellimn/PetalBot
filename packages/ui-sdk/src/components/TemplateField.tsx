import { useQuery } from '@tanstack/react-query';
import { Add } from '../icons/icons.generated.ts';
import { useEffect, useRef, useState } from 'react';
import { appendFormat, assignable, type FlowType } from '@petalbot/flows';
import { useApi } from '../client/context.tsx';
import { unknownValues, type ValueGroup } from '../values/values.ts';
import { Button } from './Button.tsx';
import { OutsideField, useFieldControl } from './Field.tsx';
import { Textarea } from './Input.tsx';
import { ValuePicker } from './ValuePicker.tsx';
import styles from './TemplateField.module.css';

/** What `POST /api/flows/preview` answers. */
export interface TemplatePreview {
  readonly text: string;
  readonly warnings: readonly string[];
  readonly errors: readonly {
    readonly message: string;
    readonly start: number;
    readonly end: number;
  }[];
}

export interface TemplateFieldProps {
  /**
   * Accessible name of the text box. Inside a `Field`, the field's label names it instead
   * (and shows as its header); outside one, it is required.
   */
  readonly label?: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly groups: readonly ValueGroup[];
  /** How an expression reads in the picker and in the box (ids -> names). Default: as is. */
  readonly display?: (expr: string) => string;
  /** What a picked expression becomes in the box (shortcuts). Default: `display(expr)`. */
  readonly insertAs?: (expr: string) => string;
  /** Root values the preview renders with. */
  readonly samples: Readonly<Record<string, unknown>>;
  /** Their flow types, so the preview shows times as times. */
  readonly types?: Readonly<Record<string, FlowType>>;
  readonly rows?: number;
  /** Shown while the text is empty (e.g. the default a cleared text falls back to). */
  readonly placeholder?: string;
  /**
   * Names values the groups don't offer as an error (`Unknown value {minimum}.`). For fields
   * whose values are all in `groups`; check `unknownValues` before saving.
   */
  readonly strict?: boolean;
}

const asIs = (expr: string) => expr;

/** What a template can show: anything text takes, and times. */
const fitsTemplate = (type: FlowType) => type.kind === 'time' || assignable(type, { kind: 'text' });

/** The query key every template preview lives under: invalidate it when values may have changed. */
export const TEMPLATE_PREVIEWS = ['templates', 'preview'] as const;

/** A template text box with "Insert value" (with formats) and a live preview from the server. */
export function TemplateField({
  label,
  value,
  onChange,
  groups,
  display = asIs,
  insertAs,
  samples,
  types,
  rows = 2,
  placeholder,
  strict = false,
}: TemplateFieldProps) {
  const api = useApi();
  const inField = useFieldControl().id !== undefined;
  const box = useRef<HTMLTextAreaElement>(null);
  // A box never focused reports its cursor at 0: insert at the end then.
  const focused = useRef(false);
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [value]);
  const preview = useQuery({
    queryKey: [...TEMPLATE_PREVIEWS, debounced, samples, types],
    queryFn: async () =>
      (await api.post('/api/flows/preview', {
        template: debounced,
        samples,
        ...(types === undefined ? {} : { types }),
      })) as TemplatePreview,
    enabled: debounced.includes('{'),
  });
  const unknown = strict ? unknownValues(value, groups) : [];
  const roots = (groups[0]?.nodes ?? []).map((node) => display(node.expr)).join(', ');
  return (
    <div className={styles.templateEditor}>
      <Textarea
        ref={box}
        onFocus={() => {
          focused.current = true;
        }}
        aria-label={inField ? undefined : label}
        rows={rows}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <div className={styles.inline}>
        {/* Only the text box is the Field's control: the picker's inputs have their own names. */}
        <OutsideField>
          <ValuePicker
            groups={groups}
            type={fitsTemplate}
            display={display}
            formats
            onPick={(expr, format) => {
              const shown = (insertAs ?? display)(expr);
              const inserted =
                format === undefined ? shown : appendFormat(shown, format.name, format.args);
              const at =
                (focused.current ? box.current?.selectionStart : undefined) ?? value.length;
              onChange(`${value.slice(0, at)}{${inserted}}${value.slice(at)}`);
            }}
            trigger={
              <Button size="sm" variant="ghost" icon={Add}>
                Insert value
              </Button>
            }
          />
        </OutsideField>
      </div>
      {unknown.length > 0 ? (
        <p role="alert" className={styles.error}>
          {`Unknown value ${unknown.map((expr) => `{${expr}}`).join(', ')}. Values: ${roots}.`}
        </p>
      ) : null}
      {unknown.length === 0 && debounced.includes('{') && preview.data ? (
        <p className={styles.preview}>
          {preview.data.errors.length > 0
            ? preview.data.errors.map((error) => error.message).join('; ')
            : `Preview: ${preview.data.text}`}
        </p>
      ) : null}
      {(unknown.length === 0 ? (preview.data?.warnings ?? []) : []).map((warning) => (
        <p key={warning} className={styles.muted}>
          {warning}
        </p>
      ))}
    </div>
  );
}
