import { useId, type ReactNode } from 'react';
import { Button } from './Button.tsx';
import styles from './Surface.module.css';
import { Toggletip } from './Toggletip.tsx';
import { useUnsavedChanges } from './UnsavedChanges.tsx';

/** A surface's save scope: the footer's state and actions. */
export interface SaveState {
  readonly dirty: boolean;
  readonly saving?: boolean;
  /** Why Save is not possible right now (an invalid field); shown instead of "Unsaved changes". */
  readonly blocked?: ReactNode;
  /** Saves; resolves true once stored (Save in the leave dialog goes on afterwards). */
  readonly onSave: () => Promise<boolean>;
  readonly onDiscard: () => void;
  /** Default "Save". */
  readonly saveLabel?: string;
  /**
   * For pages that leave an edit mode: while clean, the footer shows "No changes" and a Done
   * button calling this next to the disabled Save.
   */
  readonly onDone?: () => void;
}

export interface SaveFooterProps {
  readonly save: SaveState;
  /** Default true: a dirty footer guards leaving (`useUnsavedChanges`). False: the page guards. */
  readonly guardLeave?: boolean;
}

export interface SurfaceProps {
  readonly title: ReactNode;
  /** What the thing is, opened from an (i) button after the title (outside the heading). */
  readonly info?: ReactNode;
  /** The (i) button's name; default "About <title>" for a text title. */
  readonly infoLabel?: string;
  /** At the end of the header: the record's On switch, a "..." menu. */
  readonly actions?: ReactNode;
  /** Makes the surface a save scope with a sticky footer that guards leaving. */
  readonly save?: SaveState;
  readonly children: ReactNode;
}

/** One thing on a page: one record or one save scope. */
export function Surface({ title, info, infoLabel, actions, save, children }: SurfaceProps) {
  const id = useId();
  return (
    <section className={styles.surface} aria-labelledby={id}>
      <header className={styles.header}>
        <h2 id={id} className={styles.title}>
          {title}
        </h2>
        {info !== undefined ? (
          <Toggletip
            label={infoLabel ?? (typeof title === 'string' ? `About ${title}` : 'More information')}
          >
            {info}
          </Toggletip>
        ) : null}
        {actions !== undefined ? <div className={styles.actions}>{actions}</div> : null}
      </header>
      {children}
      {save !== undefined ? <SaveFooter save={save} /> : null}
    </section>
  );
}

/** A save scope's sticky footer: Discard and Save (Surface's `save`), or standalone on a page. */
export function SaveFooter({ save, guardLeave = true }: SaveFooterProps) {
  // The leave dialog offers Save while this scope can save (not blocked by an invalid field).
  useUnsavedChanges(guardLeave && save.dirty, save.blocked === undefined ? save.onSave : undefined);
  const label = save.saveLabel ?? 'Save';
  const saving = save.saving === true;
  if (!save.dirty) {
    return (
      <footer className={styles.footer}>
        {save.onDone === undefined ? null : (
          <>
            <span className={styles.note}>No changes</span>
            <Button variant="secondary" onClick={save.onDone}>
              Done
            </Button>
          </>
        )}
        <Button disabled>{label}</Button>
      </footer>
    );
  }
  const blocked = save.blocked !== undefined;
  return (
    <footer className={styles.footer} data-dirty>
      <span className={styles.note} data-blocked={blocked || undefined}>
        {blocked ? save.blocked : 'Unsaved changes'}
      </span>
      <Button variant="ghost" disabled={saving} onClick={save.onDiscard}>
        Discard
      </Button>
      <Button
        variant="primary"
        loading={saving}
        disabled={blocked}
        onClick={() => {
          void save.onSave();
        }}
      >
        {label}
      </Button>
    </footer>
  );
}

export interface SurfaceSectionProps {
  /** In title case, as given ("Count Limits"). */
  readonly title?: ReactNode;
  /** A rule or concept, opened from an (i) button after the heading. */
  readonly info?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** A part of a surface, separated from the previous one by a line. */
export function SurfaceSection({ title, info, actions, children }: SurfaceSectionProps) {
  const titled = title !== undefined;
  const headed = titled || info !== undefined || actions !== undefined;
  return (
    // Not named: a named <section> would make every part of a form a landmark of its own.
    <section className={styles.section}>
      {headed ? (
        <header className={styles.sectionHeader}>
          {titled ? <h3 className={styles.sectionTitle}>{title}</h3> : null}
          {info !== undefined ? (
            <Toggletip label={typeof title === 'string' ? `About ${title}` : 'More information'}>
              {info}
            </Toggletip>
          ) : null}
          {actions !== undefined ? <div className={styles.actions}>{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}
