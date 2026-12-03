import { createContext, useContext, useId, type ReactNode } from 'react';
import styles from './Field.module.css';
import { ResetToDefault, type ResetToDefaultProps } from './ResetToDefault.tsx';
import { Toggletip } from './Toggletip.tsx';

interface FieldControl {
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
}

const FieldContext = createContext<FieldControl | null>(null);

/** Attributes a control inside a `Field` needs; nothing outside one. */
export function useFieldControl(): Partial<Record<'id' | 'aria-describedby', string>> & {
  'aria-invalid'?: true;
} {
  const field = useContext(FieldContext);
  if (!field) return {};
  return {
    id: field.id,
    ...(field.describedBy === undefined ? {} : { 'aria-describedby': field.describedBy }),
    ...(field.invalid ? { 'aria-invalid': true as const } : {}),
  };
}

/** Controls inside it are not the surrounding `Field`'s control (e.g. a picker's search box). */
export function OutsideField({ children }: { readonly children: ReactNode }) {
  return <FieldContext value={null}>{children}</FieldContext>;
}

export interface FieldProps {
  readonly label: ReactNode;
  readonly help?: ReactNode;
  readonly error?: ReactNode;
  /** A rule or consequence, opened from an (i) button next to the label. */
  readonly info?: ReactNode;
  /**
   * For values with a declared default: `changed` shows a "Custom" tag, `onReset` also a
   * "Reset to default" button that should put the default into the draft (focus moves to the
   * control). Read-only views pass `changed` only.
   */
  readonly reset?: ResetToDefaultProps;
  /** One Input, Textarea or Select. */
  readonly children: ReactNode;
}

export function Field({ label, help, error, info, reset, children }: FieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy =
    [help === undefined ? undefined : helpId, error === undefined ? undefined : errorId]
      .filter((value) => value !== undefined)
      .join(' ') || undefined;
  return (
    <div className={styles.field}>
      {info === undefined && reset?.changed !== true ? (
        <label id={`${id}-label`} className={styles.label} htmlFor={id}>
          {label}
        </label>
      ) : (
        <div className={styles.labelRow}>
          <label id={`${id}-label`} className={styles.label} htmlFor={id}>
            {label}
          </label>
          {info === undefined ? null : (
            <Toggletip label={typeof label === 'string' ? `About ${label}` : 'More information'}>
              {info}
            </Toggletip>
          )}
          {reset === undefined ? null : (
            <ResetToDefault
              changed={reset.changed}
              {...(reset.onReset === undefined
                ? {}
                : {
                    onReset: () => {
                      reset.onReset?.();
                      document.getElementById(id)?.focus();
                    },
                  })}
            />
          )}
        </div>
      )}
      <FieldContext value={{ id, describedBy, invalid: error !== undefined }}>
        {children}
      </FieldContext>
      {help !== undefined ? (
        <p id={helpId} className={styles.help}>
          {help}
        </p>
      ) : null}
      {error !== undefined ? (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
