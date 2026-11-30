/** The top of a command's surface, shared by own and plugin commands: name and aliases. */
import type { ReactNode } from 'react';
import { Field, Input, TagInput, type FieldProps } from '@petalbot/ui-sdk';
import styles from '../panel.module.css';

export function CommandBasics({
  name,
  aliases,
  onName,
  onAliases,
  disabled,
  nameError,
  aliasesError,
  nameReset,
  aliasesReset,
  children,
}: {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly onName: (name: string) => void;
  readonly onAliases: (aliases: string[]) => void;
  readonly disabled: boolean;
  readonly nameError?: string | undefined;
  readonly aliasesError?: string | undefined;
  readonly nameReset?: FieldProps['reset'];
  readonly aliasesReset?: FieldProps['reset'];
  /** More fields in the same grid (e.g. "Who can use it"). */
  readonly children?: ReactNode;
}) {
  return (
    <div className={styles.grid}>
      <Field
        label="Name"
        {...(nameError === undefined ? {} : { error: nameError })}
        {...(nameReset === undefined ? {} : { reset: nameReset })}
      >
        <Input
          prefix="!"
          disabled={disabled}
          value={name}
          onChange={(event) => {
            onName(event.target.value.replace(/^!/, '').toLowerCase());
          }}
        />
      </Field>
      <Field
        label="Aliases"
        {...(aliasesError === undefined ? {} : { error: aliasesError })}
        {...(aliasesReset === undefined ? {} : { reset: aliasesReset })}
      >
        <TagInput
          prefix="!"
          values={aliases}
          placeholder="Add an alias"
          words
          disabled={disabled}
          onChange={(next) => {
            onAliases(next.map((alias) => alias.toLowerCase()));
          }}
        />
      </Field>
      {children}
    </div>
  );
}
