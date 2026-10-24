/**
 * The component editor: code on the left (Markup, CSS, Slots & modes), the live preview on the
 * right. Problems with the slot templates or the component block saving; markup the sanitizer
 * would drop is listed, because the overlay never shows it.
 */
import { useState } from 'react';
import { Button, Field, Textarea } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import {
  ComponentBody,
  checkSlotTemplates,
  sanitizeMarkup,
  type SavedComponent,
} from '../component/index.ts';
import styles from '../panel.module.css';
import { ComponentPreview } from './ComponentPreview.tsx';
import { SlotsModesForm } from './SlotsModesForm.tsx';

type Tab = 'markup' | 'css' | 'slots';
const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'markup', label: 'Markup' },
  { id: 'css', label: 'CSS' },
  { id: 'slots', label: 'Slots & modes' },
];

const bodyOf = ({ markup, css, slots, modes, defaultMode }: SavedComponent): ComponentBody => ({
  markup,
  css,
  slots,
  modes,
  defaultMode,
});

export function ComponentEditor({
  componentRef,
  component,
  onBack,
}: {
  readonly componentRef: string;
  /** The stored version: where Discard goes back to. */
  readonly component: SavedComponent;
  readonly onBack: () => void;
}) {
  const [draft, setDraft] = useState<ComponentBody>(() => bodyOf(component));
  const [tab, setTab] = useState<Tab>('markup');
  const update = api.variables.updateComponent.useMutation({
    error: 'Could not save the component',
    success: 'Saved',
  });

  const templateProblems = checkSlotTemplates(draft.markup, draft.slots);
  const parsed = ComponentBody.safeParse(draft);
  const problems = [
    ...templateProblems,
    ...(parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)),
  ];
  const removed = sanitizeMarkup(draft.markup, window).removed;

  return (
    <div className={styles.form}>
      <div className={styles.toolbar}>
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <h2 className={styles.title}>{component.name}</h2>
        <Button
          variant="ghost"
          onClick={() => {
            setDraft(bodyOf(component));
          }}
        >
          Discard
        </Button>
        <Button
          variant="primary"
          disabled={problems.length > 0}
          loading={update.isPending}
          onClick={() => {
            if (parsed.success) update.mutate({ ref: componentRef, ...parsed.data });
          }}
        >
          Save
        </Button>
      </div>
      <div className={styles.editor}>
        <div className={styles.form}>
          <div className={styles.tabs}>
            {TABS.map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={item.id === tab ? 'primary' : 'ghost'}
                aria-pressed={item.id === tab}
                onClick={() => {
                  setTab(item.id);
                }}
              >
                {item.label}
              </Button>
            ))}
          </div>
          {tab === 'markup' ? (
            <Field label="Markup" help="HTML and SVG; slots as {name}, e.g. {current} : {goal}.">
              <Textarea
                className={styles.code}
                spellCheck={false}
                value={draft.markup}
                onChange={(event) => {
                  setDraft({ ...draft, markup: event.target.value });
                }}
              />
            </Field>
          ) : tab === 'css' ? (
            <Field label="CSS" help="Number slots are --<name> on .pb-root; tokens are --theme-*.">
              <Textarea
                className={styles.code}
                spellCheck={false}
                value={draft.css}
                onChange={(event) => {
                  setDraft({ ...draft, css: event.target.value });
                }}
              />
            </Field>
          ) : (
            <SlotsModesForm draft={draft} onChange={setDraft} />
          )}
          {problems.length === 0 ? null : (
            <ul className={styles.problems} aria-label="Problems">
              {[...new Set(problems)].map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
          {removed.length === 0 ? null : (
            <p className={styles.usage}>Removed when shown: {removed.join(', ')}</p>
          )}
        </div>
        <ComponentPreview
          draft={draft}
          onSample={(slotId, sample) => {
            setDraft({
              ...draft,
              slots: draft.slots.map((slot) => (slot.id === slotId ? { ...slot, sample } : slot)),
            });
          }}
        />
      </div>
    </div>
  );
}
