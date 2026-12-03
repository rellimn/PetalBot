import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import {
  braceTyped,
  insertValue,
  outsideEdit,
  onlyValue,
  replaceValue,
  selectValueFirst,
  textRanges,
  valueRanges,
} from '../src/values/pill-text.ts';

const at = (doc: string, anchor: number, head = anchor) =>
  EditorState.create({ doc, selection: EditorSelection.single(anchor, head) });

describe('ranges', () => {
  it('finds values and escaped braces', () => {
    expect(textRanges("a{user}{{b}} {x ?? '}'}")).toEqual([
      { kind: 'value', from: 1, to: 7, source: 'user' },
      { kind: 'brace', from: 7, to: 9 },
      { kind: 'brace', from: 10, to: 12 },
      { kind: 'value', from: 13, to: 23, source: "x ?? '}'" },
    ]);
  });

  it('leaves a { that never closes and a lone } alone', () => {
    expect(textRanges('a } b { c')).toEqual([]);
  });

  it('knows a text that is just one value', () => {
    expect(onlyValue('{user | upper}')).toBe('user | upper');
    expect(onlyValue('{user}!')).toBeUndefined();
    expect(onlyValue('{a}{b}')).toBeUndefined();
    expect(onlyValue('')).toBeUndefined();
    expect(valueRanges('{a}{{')).toHaveLength(1);
  });
});

describe('editing rules', () => {
  it('selects a value before Backspace removes it', () => {
    const spec = selectValueFirst(at('a{user}', 7), 'backward');
    const state = at('a{user}', 7).update(spec ?? {}).state;
    expect(state.selection.main.anchor).toBe(7);
    expect(state.selection.main.head).toBe(1);
  });

  it('selects a value before Delete removes it', () => {
    const state = at('{user}b', 0).update(
      selectValueFirst(at('{user}b', 0), 'forward') ?? {},
    ).state;
    expect([state.selection.main.anchor, state.selection.main.head]).toEqual([0, 6]);
  });

  it('leaves other deletes to the default command', () => {
    expect(selectValueFirst(at('abc', 2), 'backward')).toBeUndefined();
    expect(selectValueFirst(at('a{user}', 1, 7), 'backward')).toBeUndefined();
  });

  it('opens the picker for {, types {{ for a second {, and }} for }', () => {
    expect(braceTyped('{', false, 3, 3)).toEqual({ openPicker: true });
    const second = braceTyped('{', true, 3, 3);
    expect(!second.openPicker && at('abc', 3).update(second.spec).state.doc.toString()).toBe(
      'abc{{',
    );
    const closing = braceTyped('}', false, 1, 1);
    expect(!closing.openPicker && at('ab', 1).update(closing.spec).state.doc.toString()).toBe(
      'a}}b',
    );
  });

  it('inserts a value over the selection, caret after it', () => {
    const state = at('Hi you!', 3, 6).update(insertValue(at('Hi you!', 3, 6), 'user')).state;
    expect(state.doc.toString()).toBe('Hi {user}!');
    expect(state.selection.main.head).toBe(9);
  });

  it('replaces or removes the value at a position', () => {
    const start = at('Hi {user}!', 0);
    expect(start.update(replaceValue(start, 3, 'user | upper') ?? {}).state.doc.toString()).toBe(
      'Hi {user | upper}!',
    );
    expect(start.update(replaceValue(start, 3, undefined) ?? {}).state.doc.toString()).toBe('Hi !');
    expect(replaceValue(start, 0, 'x')).toBeUndefined();
  });
});

describe('outsideEdit', () => {
  it('replaces only what differs', () => {
    expect(outsideEdit('Hi {name}, welcome', 'Hi {name}, welcome back')).toEqual({
      from: 18,
      to: 18,
      insert: ' back',
    });
    expect(outsideEdit("{b currency='Gems'}", "{b currency='g1'}")).toEqual({
      from: 13,
      to: 17,
      insert: 'g1',
    });
    expect(outsideEdit('aaa', 'aa')).toEqual({ from: 2, to: 3, insert: '' });
    expect(outsideEdit('same', 'same')).toBeUndefined();
  });
});
