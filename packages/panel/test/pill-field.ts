/**
 * Editing a pill field (the UI SDK's CodeMirror text box) in tests: typing through the DOM
 * races CodeMirror's DOM observer in happy-dom, so these edit its document as one user edit.
 * `{...}` in the text is stored text (a value), not the value picker.
 */
import { act } from '@testing-library/react';
import { EditorView } from '@codemirror/view';

function viewOf(box: Element): EditorView {
  const view = EditorView.findFromDOM(box as HTMLElement);
  if (view === null) throw new Error('Not a pill field');
  return view;
}

/** The field's stored text (`Hi {user}`). */
export function pillFieldText(box: Element): string {
  return viewOf(box).state.doc.toString();
}

/** Types `text` at the end of the field. */
export function typeInPillField(box: Element, text: string): void {
  const view = viewOf(box);
  const end = view.state.doc.length;
  act(() => {
    view.dispatch({
      changes: { from: end, insert: text },
      selection: { anchor: end + text.length },
      userEvent: 'input.type',
    });
  });
}

/** Replaces the field's whole text. */
export function setPillField(box: Element, text: string): void {
  const view = viewOf(box);
  act(() => {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: text.length },
      userEvent: 'input.type',
    });
  });
}
