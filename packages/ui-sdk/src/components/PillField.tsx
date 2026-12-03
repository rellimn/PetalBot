import { useQuery } from '@tanstack/react-query';
import { Compartment, EditorState, Transaction, type Extension } from '@codemirror/state';
import { EditorView, placeholder as placeholderText } from '@codemirror/view';
import { history } from '@codemirror/commands';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { assignable, formatsFor, type FlowType } from '@petalbot/flows';
import { Add } from '../icons/icons.generated.ts';
import { useApi } from '../client/context.tsx';
import { includeNumber } from '../values/format-chain.ts';
import { baseExpr, type ChoiceLabel } from '../values/pill-label.ts';
import {
  braceTyped,
  insertValue,
  onlyValue,
  outsideEdit,
  replaceValue,
  valueRanges,
} from '../values/pill-text.ts';
import { FUNCTION_VALUES, findNode, unknownValues, type ValueGroup } from '../values/values.ts';
import { Button } from './Button.tsx';
import { useChoiceLabel } from './choice-label.ts';
import { OutsideField, useFieldControl } from './Field.tsx';
import {
  outsideChange,
  pillConfig,
  pillEditor,
  pillElement,
  type PillHandlers,
} from './pill-editor.ts';
import { fitsBelow, leftOfPanel, makeRoomBelow, type PopoverAnchor } from './Popover.tsx';
import { ValuePopover, type MissingChoices } from './ValuePopover.tsx';
import { ValuePicker } from './ValuePicker.tsx';
import styles from './PillField.module.css';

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

export interface PillFieldProps {
  /**
   * Accessible name of the text box. Inside a `Field`, the field's label names it instead
   * (and shows as its header); outside one, it is required.
   */
  readonly label?: string;
  /** The stored template (`Hi {user}`): values show as pills named by their breadcrumb. */
  readonly value: string;
  readonly onChange: (template: string) => void;
  readonly groups: readonly ValueGroup[];
  /** How a value the groups don't offer reads (ids -> names). Default: as is. */
  readonly display?: (expr: string) => string;
  /** What a picked expression is stored as (shortcuts). Default: as is. */
  readonly insertAs?: (expr: string) => string;
  /** Root values the preview renders with (and the value popover's samples). */
  readonly samples: Readonly<Record<string, unknown>>;
  /** Their flow types, so the preview shows times as times. */
  readonly types?: Readonly<Record<string, FlowType>>;
  /** Minimum height in lines; 1 = a single line (Enter types nothing). Default 2. */
  readonly rows?: number;
  /** Shown while the text is empty (e.g. the default a cleared text falls back to). */
  readonly placeholder?: string;
  /**
   * Names values the groups don't offer as an error (`Unknown value {minimum}.`) and shows their
   * pills in the danger style. For fields whose values are all in `groups`; check
   * `unknownValues` before saving.
   */
  readonly strict?: boolean;
  /** Read only (a role without the edit permission): no "Insert value", pills open nothing. */
  readonly readOnly?: boolean;
  /** The flow editor's "Stop the flow" choice (a text that is one value); omit where unused. */
  readonly stop?: { readonly value: boolean; readonly onChange: (stop: boolean) => void };
  /** Where the value picker and popover open on desktop (the flow editor: 'left'). */
  readonly side?: 'bottom' | 'left';
  /** Focus the text when it appears, the caret at its end (an editor just opened). */
  readonly autoFocus?: boolean;
}

const asIs = (expr: string) => expr;

/** What a template can show: anything text takes, and times. */
const fitsTemplate = (type: FlowType) => type.kind === 'time' || assignable(type, { kind: 'text' });

/** The query key every template preview lives under: invalidate it when values may have changed. */
export const TEMPLATE_PREVIEWS = ['templates', 'preview'] as const;

const pillClasses = {
  pill: styles.pill ?? 'pill',
  sep: styles.sep ?? 'sep',
  note: styles.note ?? 'note',
};

/**
 * A text box whose values read as pills ("Command > User"), with "Insert value" and a live
 * preview from the server. Typing `{` opens the value picker (`{` again types a brace).
 */
export function PillField({
  label,
  value,
  onChange,
  groups,
  display = asIs,
  insertAs = asIs,
  samples,
  types,
  rows = 2,
  placeholder,
  strict = false,
  readOnly = false,
  stop,
  side,
  autoFocus = false,
}: PillFieldProps) {
  const api = useApi();
  const control = useFieldControl();
  const { choiceLabel, key: choicesKey } = useChoiceLabel(groups);
  const previewId = useId();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const dynamic = useRef(new Compartment());
  const undoHistory = useRef(new Compartment());
  // A box never focused has its caret at 0: insert at the end then.
  const focused = useRef(false);
  const [picking, setPicking] = useState<'button' | 'brace' | undefined>(undefined);
  // The value whose popover is open, by where it starts in the text.
  const [editing, setEditing] = useState<
    { readonly from: number; readonly focus?: 'add-format' | 'inputs' } | undefined
  >(undefined);
  const editFrom = useRef(0);
  const sideRef = useRef(side);
  useEffect(() => {
    sideRef.current = side;
  }, [side]);
  // A pick that opens the value popover: focus goes there, not back to the box.
  const popoverAfterPick = useRef(false);
  const anchor: PopoverAnchor = useRef({
    getBoundingClientRect: (): DOMRect => {
      const editor = view.current;
      if (editor === null) return new DOMRect();
      const pill = pillElement(editor, editFrom.current) ?? editor.contentDOM;
      return sideRef.current === 'left' ? leftOfPanel(pill) : pill.getBoundingClientRect();
    },
  });
  // Opening the picker or a popover: make room below the field first where they open below it.
  const opening = picking !== undefined || editing !== undefined;
  useEffect(() => {
    if (opening) makeRoomBelow(host.current, sideRef.current);
  }, [opening]);
  // Beside the side panel: whether the picker or popover opens below the field instead, decided
  // when it opens (there is room under the field then, or not).
  const [below, setBelow] = useState(false);
  const placeOpening = () => {
    setBelow(sideRef.current === 'left' && fitsBelow(host.current));
  };
  const edit = (from: number, focus?: 'add-format' | 'inputs') => {
    placeOpening();
    editFrom.current = from;
    popoverAfterPick.current = focus !== undefined;
    setEditing(focus === undefined ? { from } : { from, focus });
  };
  const latest = useRef<{
    onChange: (text: string) => void;
    display: (expr: string) => string;
    choiceLabel: ChoiceLabel;
    handlers: PillHandlers;
  }>({
    onChange,
    display,
    choiceLabel: () => undefined,
    handlers: { openPicker: () => undefined, openValue: () => undefined },
  });
  useEffect(() => {
    latest.current = {
      onChange,
      display,
      choiceLabel,
      handlers: {
        openPicker: () => {
          placeOpening();
          setPicking('brace');
        },
        openValue: (from) => {
          edit(from);
        },
      },
    };
  });

  const describedBy = [control['aria-describedby'], previewId].filter(Boolean).join(' ');
  const dynamicExtensions = (): Extension => [
    // `display` through the ref: the flow editor passes a new one on every edit.
    pillConfig.of({
      groups,
      display: (expr) => latest.current.display(expr),
      strict,
      classes: pillClasses,
      choiceLabel: (input, value) => latest.current.choiceLabel(input, value),
    }),
    pillEditor(() => latest.current.handlers, rows === 1),
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of({
      ...(control.id === undefined
        ? label === undefined
          ? {}
          : { 'aria-label': label }
        : { id: control.id, 'aria-labelledby': `${control.id}-label` }),
      'aria-describedby': describedBy,
      'aria-multiline': rows === 1 ? 'false' : 'true',
      ...(control['aria-invalid'] ? { 'aria-invalid': 'true' } : {}),
      ...(placeholder === undefined ? {} : { 'aria-placeholder': placeholder }),
    }),
    placeholder === undefined ? [] : placeholderText(placeholder),
  ];

  // The editor lives as long as the field; React renders only its host.
  useEffect(() => {
    const parent = host.current;
    if (parent === null) return undefined;
    const editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: value,
        extensions: [
          undoHistory.current.of(history()),
          EditorView.lineWrapping,
          dynamic.current.of(dynamicExtensions()),
          EditorView.updateListener.of((update) => {
            if (update.focusChanged && update.view.hasFocus) focused.current = true;
            if (!update.docChanged) return;
            if (update.transactions.every((t) => t.annotation(outsideChange) === true)) return;
            latest.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    if (autoFocus) {
      editor.dispatch({ selection: { anchor: editor.state.doc.length } });
      editor.focus();
    }
    return () => {
      editor.destroy();
      view.current = null;
    };
    // Created once; later props arrive through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Props the pills, keys and attributes depend on. The flow editor rebuilds its groups on every
  // edit: compared by content, so typing (and a composing keyboard) isn't interrupted by a
  // reconfigure that changes nothing.
  const groupsKey = JSON.stringify(groups);
  // What the picker and popovers offer: the field's values, then functions (text only).
  const offered = [...groups, FUNCTION_VALUES];
  const invalid = control['aria-invalid'] === true;
  useEffect(() => {
    view.current?.dispatch({ effects: dynamic.current.reconfigure(dynamicExtensions()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    groupsKey,
    choicesKey,
    strict,
    rows,
    readOnly,
    placeholder,
    label,
    control.id,
    describedBy,
    invalid,
  ]);

  // A new value from outside (a discarded draft, a normalized flow): shown, not reported. Only the
  // part that differs is replaced, so the caret keeps its place; the undo history starts over, as
  // older steps would replay edits onto text they were never made on.
  useEffect(() => {
    const editor = view.current;
    if (editor === null) return;
    const change = outsideEdit(editor.state.doc.toString(), value);
    if (change === undefined) return;
    editor.dispatch({
      changes: change,
      effects: undoHistory.current.reconfigure([]),
      annotations: [outsideChange.of(true), Transaction.addToHistory.of(false)],
    });
    editor.dispatch({
      effects: undoHistory.current.reconfigure(history()),
      annotations: outsideChange.of(true),
    });
  }, [value]);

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
    queryFn: async (): Promise<TemplatePreview> => {
      const answer = (await api.post('/api/flows/preview', {
        template: debounced,
        samples,
        ...(types === undefined ? {} : { types }),
      })) as Partial<TemplatePreview> | undefined;
      return {
        text: answer?.text ?? '',
        warnings: answer?.warnings ?? [],
        errors: answer?.errors ?? [],
      };
    },
    enabled: debounced.includes('{'),
  });

  const insert = (expr: string) => {
    const editor = view.current;
    if (editor === null) return;
    if (!focused.current) editor.dispatch({ selection: { anchor: editor.state.doc.length } });
    const { from } = editor.state.selection.main;
    editor.dispatch({ ...insertValue(editor.state, insertAs(expr)), userEvent: 'input' });
    // The popover opens by itself once where there is something to set: inputs or formats.
    const node = findNode(offered, baseExpr(expr) ?? expr);
    if (node === undefined) return;
    // A function's arguments (its range, its texts) come first, like a value's inputs.
    if ((node.inputs ?? []).length > 0 || baseExpr(expr) === undefined) edit(from, 'inputs');
    else if (formatsFor(node.type).length > 0) edit(from, 'add-format');
  };
  const changeValue = (source: string | undefined) => {
    const editor = view.current;
    if (editor === null) return;
    const spec = replaceValue(editor.state, editFrom.current, source);
    if (spec !== undefined) editor.dispatch({ ...spec, userEvent: 'input' });
  };
  const editedSource = valueRanges(value).find((range) => range.from === editing?.from)?.source;
  const include = editing === undefined ? undefined : includeNumber(value, editing.from);
  const missing: MissingChoices = {
    kind: 'text',
    ...(stop === undefined
      ? {}
      : {
          stop: {
            value: stop.value,
            allowed: onlyValue(value) !== undefined,
            onChange: stop.onChange,
          },
        }),
  };
  const typeBrace = () => {
    const editor = view.current;
    if (editor === null) return;
    const { from, to } = editor.state.selection.main;
    const typed = braceTyped('{', true, from, to);
    if (!typed.openPicker) editor.dispatch({ ...typed.spec, userEvent: 'input.type' });
  };

  const unknown = strict ? unknownValues(value, groups) : [];
  const roots = (groups[0]?.nodes ?? []).map((node) => display(node.expr)).join(', ');
  return (
    <div className={styles.pillField}>
      <div
        ref={host}
        className={styles.box}
        style={{ '--pill-rows': rows } as CSSProperties}
        data-invalid={control['aria-invalid'] ?? (unknown.length > 0 || undefined)}
        data-readonly={readOnly || undefined}
      />
      {readOnly ? null : (
        <div className={styles.inline}>
          {/* Only the text box is the Field's control: the picker's inputs have their own names. */}
          <OutsideField>
            <ValuePicker
              groups={offered}
              type={fitsTemplate}
              display={display}
              askInputs={false}
              // It opens from the field (beside the side panel, or below or above the field, never
              // over it); Insert value only opens it.
              {...(side === undefined ? {} : { side })}
              anchor={host}
              belowOf={host}
              below={below}
              open={picking !== undefined}
              onOpenChange={(open) => {
                setPicking(open ? 'button' : undefined);
              }}
              {...(picking === 'brace' ? { onBrace: typeBrace } : {})}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (popoverAfterPick.current) popoverAfterPick.current = false;
                else view.current?.focus();
              }}
              onPick={insert}
            />
            {
              <Button
                size="sm"
                variant="ghost"
                icon={Add}
                aria-expanded={picking !== undefined}
                aria-haspopup="dialog"
                onClick={() => {
                  placeOpening();
                  setPicking('button');
                }}
              >
                Insert value
              </Button>
            }
          </OutsideField>
        </div>
      )}
      {editing === undefined || editedSource === undefined || readOnly ? null : (
        <OutsideField>
          <ValuePopover
            source={editedSource}
            onChange={changeValue}
            onRemove={() => {
              changeValue(undefined);
              setEditing(undefined);
            }}
            groups={offered}
            display={display}
            samples={samples}
            type={fitsTemplate}
            missing={missing}
            open
            onOpenChange={(open) => {
              if (!open) setEditing(undefined);
            }}
            anchor={anchor}
            belowOf={host}
            below={below}
            {...(side === undefined ? {} : { side })}
            {...(editing.focus === undefined ? {} : { initialFocus: editing.focus })}
            {...(include === undefined
              ? {}
              : {
                  onIncludeNumber: () => {
                    view.current?.dispatch({ changes: include, userEvent: 'input' });
                    edit(include.from);
                  },
                })}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const editor = view.current;
              if (editor === null) return;
              const range = valueRanges(editor.state.doc.toString()).find(
                (candidate) => candidate.from === editFrom.current,
              );
              if (range !== undefined) editor.dispatch({ selection: { anchor: range.to } });
              editor.focus();
            }}
          />
        </OutsideField>
      )}
      {unknown.length > 0 ? (
        <p role="alert" className={styles.error}>
          {`Unknown value ${unknown.map((expr) => `{${expr}}`).join(', ')}. Values: ${roots}.`}
        </p>
      ) : null}
      {unknown.length === 0 && debounced.includes('{') && preview.data ? (
        <p id={previewId} className={styles.preview}>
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
