/**
 * The component editor: code on the left (Markup, CSS, Slots & modes), the live preview on the
 * right. Problems with the slot templates or the component block saving; markup the sanitizer
 * would drop is listed, because the overlay never shows it.
 */
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { appendFormat } from '@petalbot/flows';
import { Button, Field, Textarea, ValuePicker, type ValueGroup } from '@petalbot/ui-sdk';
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
  const markupBox = useRef<HTMLTextAreaElement>(null);
  // A box never focused reports its cursor at 0: insert at the end then.
  const markupFocused = useRef(false);
  const slotGroups: ValueGroup[] = [
    {
      label: 'Slots',
      nodes: draft.slots.map((slot) => ({
        expr: slot.name,
        key: slot.name,
        type: slot.type === 'number' ? { kind: 'number', integer: false } : { kind: 'text' },
        optional: false,
        children: [],
      })),
    },
  ];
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
                  // The Markup box is remounted, never focused.
                  markupFocused.current = false;
                }}
              >
                {item.label}
              </Button>
            ))}
          </div>
          {tab === 'markup' ? (
            <>
              <Field label="Markup" help="HTML and SVG; slots as {name}, e.g. {current} : {goal}.">
                <Textarea
                  ref={markupBox}
                  onFocus={() => {
                    markupFocused.current = true;
                  }}
                  className={styles.code}
                  spellCheck={false}
                  value={draft.markup}
                  onChange={(event) => {
                    setDraft({ ...draft, markup: event.target.value });
                  }}
                />
              </Field>
              <div className={styles.toolbar}>
                <ValuePicker
                  groups={slotGroups}
                  type={() => true}
                  display={(expr) => expr}
                  formats
                  onPick={(name, format) => {
                    const inserted =
                      format === undefined ? name : appendFormat(name, format.name, format.args);
                    const at =
                      (markupFocused.current ? markupBox.current?.selectionStart : undefined) ??
                      draft.markup.length;
                    setDraft({
                      ...draft,
                      markup: `${draft.markup.slice(0, at)}{${inserted}}${draft.markup.slice(at)}`,
                    });
                  }}
                  trigger={
                    <Button size="sm" variant="ghost" icon={Plus}>
                      Insert slot
                    </Button>
                  }
                />
              </div>
            </>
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
