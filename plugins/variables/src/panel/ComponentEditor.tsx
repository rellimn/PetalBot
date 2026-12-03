/**
 * The component editor, one save scope: code on the left (Markup, CSS, Slots & Modes), the live
 * preview on the right (below on narrow screens). Problems with the slot templates or the
 * component block saving; markup the sanitizer would drop is listed, because the overlay never
 * shows it. A draft (new, duplicated or copied) is stored by its first Save; built-ins are
 * read-only.
 */
import { useRef, useState } from 'react';
import { appendFormat } from '@petalbot/flows';
import {
  icons,
  Button,
  Field,
  LoadFailed,
  Menu,
  Notification,
  Surface,
  SurfaceSection,
  Tabs,
  Textarea,
  ValuePicker,
  sameValue,
  toast,
  useLeave,
  type MenuItem,
  type ValueGroup,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import {
  ComponentBody,
  checkSlotTemplates,
  sanitizeMarkup,
  type SavedComponent,
} from '../component/index.ts';
import styles from '../panel.module.css';
import { unknownTokens } from '../component/tokens.ts';
import { ComponentPreview } from './ComponentPreview.tsx';
import { NAME_TAKEN } from './NewComponentDialog.tsx';
import { SlotsModesForm } from './SlotsModesForm.tsx';

type Tab = 'markup' | 'css' | 'slots';

/** "Insert token" groups, by kind. */
/** Grouped as Stream themes shows them, so the picker reads like the page that defines them. */
const TOKEN_GROUPS = [
  { label: 'Colors', group: 'colors' },
  { label: 'Fonts', group: 'fonts' },
  { label: 'Sizes', group: 'sizes' },
  { label: 'Spacing', group: 'spacing' },
  { label: 'Radius', group: 'radius' },
  { label: 'Own Tokens', group: 'own' },
] as const;

/** What the editor edits: a stored component, or a draft stored by its first Save. */
export type EditorTarget =
  { readonly kind: 'saved'; readonly ref: string } | { readonly kind: 'draft' };

export const bodyOf = ({
  markup,
  css,
  slots,
  modes,
  defaultMode,
}: SavedComponent): ComponentBody => ({
  markup,
  css,
  slots,
  modes,
  defaultMode,
});

export interface ComponentEditorProps {
  readonly target: EditorTarget;
  /** The stored version (or the draft's start): where Discard goes back to; its name is shown. */
  readonly component: SavedComponent;
  /** Built-ins: disabled controls, no Save; "Make a copy to edit" instead. */
  readonly readOnly: boolean;
  /** The overlays that use it (Delete waits until none do). */
  readonly usedBy: readonly { readonly id: string; readonly name: string }[];
  readonly onBack: () => void;
  /** A draft was stored: the editor goes on with it as a saved component. */
  readonly onCreated: (ref: string, saved: SavedComponent) => void;
  readonly onCopy: () => void;
  readonly onRename: () => void;
  readonly onDelete: () => void;
  readonly onExport?: (body: SavedComponent) => void;
}

export function ComponentEditor({
  target,
  component,
  readOnly,
  usedBy,
  onBack,
  onCreated,
  onCopy,
  onRename,
  onDelete,
  onExport,
}: ComponentEditorProps) {
  const [draft, setDraft] = useState<ComponentBody>(() => bodyOf(component));
  const [tab, setTab] = useState<Tab>('markup');
  const [creating, setCreating] = useState(false);
  const guard = useLeave();
  const markupBox = useRef<HTMLTextAreaElement>(null);
  // A box never focused reports its cursor at 0: insert at the end then.
  const markupFocused = useRef(false);
  const cssBox = useRef<HTMLTextAreaElement>(null);
  // Where the caret goes after "Insert token" (null: the picker closed without a pick).
  const caretAfterInsert = useRef<number | null>(null);
  const cssFocused = useRef(false);
  const tokens = api.core.themeTokenDefinitions.useQuery();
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
    ...new Set([
      ...templateProblems,
      ...(parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)),
    ]),
  ];
  const removed = sanitizeMarkup(draft.markup, window).removed;
  // Only once the definitions are known: no false alarms while they load.
  const unknown =
    tokens.data === undefined
      ? []
      : unknownTokens(draft.css, new Set(tokens.data.map((token) => token.name)));
  const tokenGroups: ValueGroup[] = TOKEN_GROUPS.map(({ label, group }) => ({
    label,
    nodes: (tokens.data ?? [])
      .filter((token) => token.group === group)
      .map((token) => ({
        expr: token.name,
        key: token.name,
        type: { kind: 'text' } as const,
        // Not a value type: no "text" label on every row.
        typeName: '',
        optional: false,
        children: [],
      })),
  })).filter((group) => group.nodes.length > 0);
  // An untouched draft counts as unsaved too, so leaving it never loses it silently.
  const dirty = target.kind === 'draft' || !sameValue(draft, bodyOf(component));
  const blocked =
    problems.length === 0
      ? undefined
      : `${String(problems.length)} ${problems.length === 1 ? 'problem' : 'problems'}`;

  const save = async (): Promise<boolean> => {
    if (!parsed.success) return false;
    if (target.kind === 'saved') {
      try {
        const result = await update.mutateAsync({ ref: target.ref, ...parsed.data });
        return result.ok;
      } catch {
        return false;
      }
    }
    setCreating(true);
    try {
      const saved = { name: component.name, ...parsed.data };
      const result = await api.variables.createComponent.call(saved);
      if (result.ok) {
        toast({ title: 'Saved', tone: 'success' });
        onCreated(result.ref, saved);
        return true;
      }
      toast(
        result.error.code === 'component-name-taken'
          ? {
              title: NAME_TAKEN,
              description: 'Rename it from the ... menu, then save.',
              tone: 'danger',
            }
          : {
              title: 'Could not create the component',
              description: result.message ?? '',
              tone: 'danger',
            },
      );
      return false;
    } catch (error) {
      toast({
        title: 'Could not create the component',
        description: error instanceof Error ? error.message : String(error),
        tone: 'danger',
      });
      return false;
    } finally {
      setCreating(false);
    }
  };

  const items: MenuItem[] = [];
  // A draft's name can change too: a name taken at its first Save needs another one.
  if (target.kind === 'saved' && !readOnly) {
    items.push({
      label: 'Duplicate',
      onSelect: () => {
        guard.leave(() => {
          onCopy();
        });
      },
    });
  }
  if (!readOnly) items.push({ label: 'Rename...', onSelect: onRename });
  if (onExport !== undefined) {
    items.push({
      label: 'Export',
      onSelect: () => {
        onExport({ name: component.name, ...draft });
      },
    });
  }
  if (target.kind === 'saved' && !readOnly) {
    const hint =
      usedBy.length === 0 ? undefined : `Used by ${usedBy.map((item) => item.name).join(', ')}`;
    items.push({
      label: 'Delete...',
      tone: 'danger',
      disabled: hint !== undefined,
      ...(hint === undefined ? {} : { hint }),
      onSelect: onDelete,
    });
  }

  const markupTab = (
    <div className={styles.form}>
      <Field label="Markup" info="HTML and SVG; slots as {name}, e.g. {current} : {goal}.">
        <Textarea
          ref={markupBox}
          onFocus={() => {
            markupFocused.current = true;
          }}
          className={styles.code}
          spellCheck={false}
          disabled={readOnly}
          value={draft.markup}
          onChange={(event) => {
            setDraft({ ...draft, markup: event.target.value });
          }}
        />
      </Field>
      {readOnly ? null : (
        <div className={styles.toolbar}>
          <ValuePicker
            groups={slotGroups}
            searchLabel="Search slots"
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
              <Button size="sm" variant="ghost" icon={icons.Add}>
                Insert slot
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
  const cssTab = (
    <div className={styles.form}>
      <Field
        label="CSS"
        info="Number slots are --<name> on .pb-root; stream theme tokens are --theme-*."
      >
        <Textarea
          ref={cssBox}
          onFocus={() => {
            cssFocused.current = true;
          }}
          className={styles.code}
          spellCheck={false}
          disabled={readOnly}
          value={draft.css}
          onChange={(event) => {
            setDraft({ ...draft, css: event.target.value });
          }}
        />
      </Field>
      {readOnly ? null : tokens.data === undefined && tokens.isError ? (
        <LoadFailed
          what="the theme tokens"
          onRetry={() => {
            void tokens.refetch();
          }}
        />
      ) : (
        <div className={styles.toolbar}>
          <ValuePicker
            groups={tokenGroups}
            label="Theme tokens"
            searchLabel="Search tokens"
            onCloseAutoFocus={(event) => {
              const caret = caretAfterInsert.current;
              const box = cssBox.current;
              if (caret === null || box === null) return;
              caretAfterInsert.current = null;
              event.preventDefault();
              box.focus();
              box.setSelectionRange(caret, caret);
            }}
            type={() => true}
            display={(expr) => expr}
            onPick={(name) => {
              const at =
                (cssFocused.current ? cssBox.current?.selectionStart : undefined) ??
                draft.css.length;
              const inserted = `var(--theme-${name})`;
              setDraft({
                ...draft,
                css: `${draft.css.slice(0, at)}${inserted}${draft.css.slice(at)}`,
              });
              // Back to typing right after the token once the picker closes.
              caretAfterInsert.current = at + inserted.length;
            }}
            trigger={
              <Button size="sm" variant="ghost" icon={icons.Add}>
                Insert token
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
  const slotsTab = (
    <fieldset className={styles.plain} disabled={readOnly}>
      <SlotsModesForm draft={draft} onChange={setDraft} />
    </fieldset>
  );

  return (
    <div className={styles.page}>
      <button
        type="button"
        className={styles.back}
        onClick={() => {
          guard.leave(() => {
            onBack();
          });
        }}
      >
        <icons.ChevronLeft size={16} aria-hidden />
        Components
      </button>
      <Surface
        title={component.name}
        actions={
          <>
            {items.length === 0 ? null : <Menu label={`${component.name} actions`} items={items} />}
            {readOnly ? (
              <Button variant="tertiary" onClick={onCopy}>
                Make a copy to edit
              </Button>
            ) : null}
          </>
        }
        {...(readOnly
          ? {}
          : {
              save: {
                dirty,
                saving: update.isPending || creating,
                ...(blocked === undefined ? {} : { blocked }),
                onSave: save,
                onDiscard: () => {
                  // Nothing is stored for a draft: discarding it closes it.
                  if (target.kind === 'draft') onBack();
                  else setDraft(bodyOf(component));
                },
              },
            })}
      >
        {readOnly ? (
          <SurfaceSection>
            <Notification
              tone="info"
              title="Built-in components can't be changed. Make a copy to edit it."
            />
          </SurfaceSection>
        ) : null}
        <SurfaceSection>
          <div className={styles.editorBody}>
            <div className={styles.editor}>
              <div className={styles.form}>
                <Tabs<Tab>
                  label="Component code"
                  value={tab}
                  onChange={(next) => {
                    setTab(next);
                    // The boxes are remounted, never focused.
                    markupFocused.current = false;
                    cssFocused.current = false;
                  }}
                  tabs={[
                    { value: 'markup', label: 'Markup', content: markupTab },
                    { value: 'css', label: 'CSS', content: cssTab },
                    { value: 'slots', label: 'Slots & Modes', content: slotsTab },
                  ]}
                />
                {problems.length === 0 ? null : (
                  <ul className={styles.problems} aria-label="Problems">
                    {problems.map((problem) => (
                      <li key={problem}>{problem}</li>
                    ))}
                  </ul>
                )}
                {removed.length === 0 ? null : (
                  <p className={styles.usage}>Removed when shown: {removed.join(', ')}</p>
                )}
                {unknown.map((name) => (
                  <p key={name} className={styles.usage}>
                    Unknown token: --theme-{name}
                  </p>
                ))}
              </div>
              <ComponentPreview
                draft={draft}
                onSample={(slotId, sample) => {
                  setDraft({
                    ...draft,
                    slots: draft.slots.map((slot) =>
                      slot.id === slotId ? { ...slot, sample } : slot,
                    ),
                  });
                }}
              />
            </div>
          </div>
        </SurfaceSection>
      </Surface>
    </div>
  );
}
