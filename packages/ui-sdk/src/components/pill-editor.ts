/**
 * The CodeMirror extensions of the pill field: the stored template is the document, each `{...}`
 * value is an atomic pill widget, `{{`/`}}` read as one brace, and keys and typed braces follow
 * the rules in `pill-text.ts`.
 */
import {
  Annotation,
  Facet,
  RangeSetBuilder,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap, type DecorationSet } from '@codemirror/view';
import {
  defaultKeymap,
  deleteGroupBackward,
  deleteGroupForward,
  historyKeymap,
  redo,
} from '@codemirror/commands';
import {
  baseExpr,
  pillLabel,
  pillNotes,
  type ChoiceLabel,
  type PillLabel,
} from '../values/pill-label.ts';
import { braceTyped, selectValueFirst, textRanges, valueRanges } from '../values/pill-text.ts';
import { findNode, type ValueGroup } from '../values/values.ts';
import { chosenOf } from './ValueInputs.tsx';

/** The class names pills are drawn with (CSS Modules of the field). */
export interface PillClasses {
  readonly pill: string;
  readonly sep: string;
  readonly note: string;
}

/** What the pills read from: the field's values and how unknown ones show. */
export interface PillConfig {
  readonly groups: readonly ValueGroup[];
  readonly display: (expr: string) => string;
  readonly strict: boolean;
  readonly classes: PillClasses;
  /** Names stored choice inputs ("of Dewdrops"); their stored value shows otherwise. */
  readonly choiceLabel?: ChoiceLabel;
}

const NO_CONFIG: PillConfig = {
  groups: [],
  display: (expr) => expr,
  strict: false,
  classes: { pill: 'pill', sep: 'sep', note: 'note' },
};

export const pillConfig = Facet.define<PillConfig, PillConfig>({
  combine: (values) => values[0] ?? NO_CONFIG,
});

/** Marks a change that came from outside (a new `value`): not reported, not undone. */
export const outsideChange = Annotation.define<boolean>();

class PillWidget extends WidgetType {
  readonly label: PillLabel;
  readonly danger: boolean;
  readonly selected: boolean;
  readonly classes: PillClasses;

  constructor(label: PillLabel, danger: boolean, selected: boolean, classes: PillClasses) {
    super();
    this.label = label;
    this.danger = danger;
    this.selected = selected;
    this.classes = classes;
  }

  override eq(other: PillWidget): boolean {
    return (
      other.danger === this.danger &&
      other.selected === this.selected &&
      other.classes === this.classes &&
      other.label.formats === this.label.formats &&
      other.label.inputs === this.label.inputs &&
      other.label.crumbs.join('\u0000') === this.label.crumbs.join('\u0000')
    );
  }

  override toDOM(): HTMLElement {
    const pill = document.createElement('span');
    pill.className = this.classes.pill;
    if (this.danger) pill.dataset.danger = '';
    if (this.selected) pill.dataset.selected = '';
    this.label.crumbs.forEach((crumb, at) => {
      if (at > 0) {
        const sep = document.createElement('span');
        sep.className = this.classes.sep;
        sep.textContent = ' > ';
        pill.append(sep);
      }
      pill.append(crumb);
    });
    const notes = pillNotes(this.label);
    if (notes !== undefined) {
      const note = document.createElement('span');
      note.className = this.classes.note;
      note.textContent = ` ${notes}`;
      pill.append(note);
    }
    return pill;
  }

  // Clicks reach the editor's handlers (a click opens the value's popover).
  override ignoreEvent(): boolean {
    return false;
  }
}

class BraceWidget extends WidgetType {
  readonly char: string;

  constructor(char: string) {
    super();
    this.char = char;
  }

  override eq(other: BraceWidget): boolean {
    return other.char === this.char;
  }

  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.textContent = this.char;
    return span;
  }
}

/** A value with a required input that is not set (and has no start). */
function needsInput(source: string, groups: readonly ValueGroup[]): boolean {
  const base = baseExpr(source);
  const node = base === undefined ? undefined : findNode(groups, base);
  if (node === undefined) return false;
  const chosen = chosenOf(node, source);
  return (node.inputs ?? []).some((input) => !input.optional && chosen[input.name] === '');
}

function decorate(state: EditorState): DecorationSet {
  const config = state.facet(pillConfig);
  const builder = new RangeSetBuilder<Decoration>();
  const { main } = state.selection;
  for (const range of textRanges(state.doc.toString())) {
    if (range.kind === 'brace') {
      const char = state.doc.sliceString(range.from, range.from + 1);
      builder.add(range.from, range.to, Decoration.replace({ widget: new BraceWidget(char) }));
      continue;
    }
    const label = pillLabel(range.source, config.groups, config.display, config.choiceLabel);
    const danger =
      !label.valid || (config.strict && !label.known) || needsInput(range.source, config.groups);
    const selected = !main.empty && main.from <= range.from && main.to >= range.to;
    builder.add(
      range.from,
      range.to,
      Decoration.replace({ widget: new PillWidget(label, danger, selected, config.classes) }),
    );
  }
  return builder.finish();
}

const pills = StateField.define<DecorationSet>({
  create: decorate,
  update: (decorations, transaction) =>
    transaction.docChanged ||
    transaction.selection !== undefined ||
    transaction.startState.facet(pillConfig) !== transaction.state.facet(pillConfig)
      ? decorate(transaction.state)
      : decorations,
  provide: (field) => [
    EditorView.decorations.from(field),
    // A function of the view: the field's value itself throws on caret moves.
    EditorView.atomicRanges.of((view) => view.state.field(field)),
  ],
});

/** What the field does when the editor asks for more than text. */
export interface PillHandlers {
  /** `{` was typed: open the value picker (nothing is typed). */
  readonly openPicker: () => void;
  /** Open the popover of the value starting at `from`. */
  readonly openValue: (from: number) => void;
}

/** The value whose range is exactly the selection. */
function selectedValue(state: EditorState): number | undefined {
  const { main } = state.selection;
  if (main.empty) return undefined;
  return valueRanges(state.doc.toString()).find(
    (range) => range.from === main.from && range.to === main.to,
  )?.from;
}

const selectFirst =
  (direction: 'backward' | 'forward', byWord: boolean) =>
  (view: EditorView): boolean => {
    const spec = selectValueFirst(view.state, direction);
    if (spec !== undefined) {
      view.dispatch(spec);
      return true;
    }
    if (!byWord) return false;
    return direction === 'backward' ? deleteGroupBackward(view) : deleteGroupForward(view);
  };

/** The pills, their keys, typed braces and clicks. `singleLine`: Enter types nothing. */
export function pillEditor(handlers: () => PillHandlers, singleLine: boolean): Extension {
  return [
    pills,
    keymap.of([
      { key: 'Backspace', run: selectFirst('backward', false) },
      { key: 'Delete', run: selectFirst('forward', false) },
      { key: 'Mod-Backspace', run: selectFirst('backward', true) },
      { key: 'Mod-Delete', run: selectFirst('forward', true) },
      // CodeMirror binds it only where it detects Linux.
      { key: 'Ctrl-Shift-z', run: redo, preventDefault: true },
      {
        key: 'Enter',
        run: (view) => {
          const from = selectedValue(view.state);
          if (from !== undefined && !view.state.readOnly) {
            handlers().openValue(from);
            return true;
          }
          return singleLine;
        },
      },
      ...historyKeymap,
      ...defaultKeymap,
    ]),
    EditorView.inputHandler.of((view, from, to, text) => {
      if (text !== '{' && text !== '}') return false;
      const typed = braceTyped(text, false, from, to);
      if (typed.openPicker) handlers().openPicker();
      else view.dispatch({ ...typed.spec, userEvent: 'input.type' });
      return true;
    }),
    EditorView.domEventHandlers({
      click(event, view) {
        if (view.state.readOnly || !(event.target instanceof Element)) return false;
        const { pill } = view.state.facet(pillConfig).classes;
        const element = event.target.closest(`.${CSS.escape(pill)}`);
        if (element === null) return false;
        const at = view.posAtDOM(element);
        const range = valueRanges(view.state.doc.toString()).find(
          (candidate) => candidate.from <= at && at < candidate.to,
        );
        if (range === undefined) return false;
        handlers().openValue(range.from);
        return true;
      },
    }),
  ];
}

/** The pill of the value at `from` on screen, for a popover to open next to. */
export function pillElement(view: EditorView, from: number): Element | undefined {
  const { pill } = view.state.facet(pillConfig).classes;
  return [...view.contentDOM.querySelectorAll(`.${CSS.escape(pill)}`)].find(
    (element) => view.posAtDOM(element) === from,
  );
}
