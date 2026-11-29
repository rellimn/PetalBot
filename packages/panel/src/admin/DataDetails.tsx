import { useState } from 'react';
import { ExpandChevron } from '@petalbot/ui-sdk';
import styles from './admin.module.css';

/** A folded JSON value in a log or event row. */
export function DataDetails({ label, value }: { readonly label: string; readonly value: unknown }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className={styles.details}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>
        {label}
        <ExpandChevron open={open} />
      </summary>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}
